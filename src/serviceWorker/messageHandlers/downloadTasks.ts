/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { InsufficientQuota } from '#domain/useCases/fetchTweetSolution'
import type { DownloadPost } from '#domain/valueObjects/downloadTask'
import { TweetInfo } from '#domain/valueObjects/tweetInfo'
import { getText as i18n } from '#libs/i18n'
import { WebExtAction } from '#libs/webExtMessage'
import type {
  BrowsedMediaSnapshot,
  DownloadTaskRequest,
} from '#libs/webExtMessage/messages/downloadTasks'
import {
  DownloadTweetMedia,
  type InfraProvider,
} from '../../applicationUseCases/downloadTweetMedia'
import { downloadTasks, wakeDownloadQueue } from '../downloadTasks'
import { type MessageContextHandler, makeErrorResponse } from '../messageRouter'
import { tabTransactionIdProvider } from './downloadMediaHandler'
import Joi from 'joi'
import { type Runtime, storage, tabs } from 'webextension-polyfill'

const tabId = Joi.number().integer().min(0)
const requestSchema = Joi.alternatives<DownloadTaskRequest>()
  .try(
    Joi.object({ command: Joi.valid('list').required() }),
    Joi.object({
      command: Joi.valid('preparation').required(),
      id: Joi.string().uuid().required(),
    }),
    Joi.object({ command: Joi.valid('preview').required(), tabId }),
    Joi.object({
      command: Joi.valid('start').required(),
      id: Joi.string().uuid(),
      tabId,
      lookup: Joi.boolean(),
      page: Joi.string().uri({ scheme: 'https' }).required(),
      postIds: Joi.array()
        .items(Joi.string().pattern(/^\d+$/))
        .min(1)
        .unique()
        .required(),
    }),
    Joi.object({
      command: Joi.valid('lookup').required(),
      id: Joi.string().uuid().required(),
    }),
    Joi.object({
      command: Joi.valid('control').required(),
      id: Joi.string().uuid().required(),
      action: Joi.valid('pause', 'resume', 'retry').required(),
    })
  )
  .required()

const isXPage = (url?: string) =>
  /^https:\/\/(?:mobile\.)?x\.com\//.test(url ?? '')

const sourceTab = (sender: Runtime.MessageSender, requested?: number) => {
  const id = isXPage(sender.url ?? sender.tab?.url)
    ? sender.frameId === 0
      ? sender.tab?.id
      : undefined
    : requested
  if (id === undefined) throw new Error('The X source tab is unavailable.')
  return id
}

const readPage = async (id: number): Promise<BrowsedMediaSnapshot> => {
  const tab = await tabs.get(id)
  if (!isXPage(tab.url)) {
    return { page: '', supported: false, posts: [] }
  }
  return tabs.sendMessage(
    id,
    { action: WebExtAction.ReadBrowsedMediaPosts },
    { frameId: 0 }
  )
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const lookupCooldownKey = 'download-task-lookup-retry-at'
const lookupInterval = 1000
const defaultLookupCooldown = 60_000

export const downloadTaskMessageHandler = (
  infra: InfraProvider
): MessageContextHandler => {
  const useCase = new DownloadTweetMedia(infra)
  let lookupQueue: Promise<unknown> = Promise.resolve()
  let nextLookupAt = 0
  let blockedUntil = 0

  async function getLookupRetryAt() {
    const saved = (await storage.local.get(lookupCooldownKey))[
      lookupCooldownKey
    ]
    const retryAt = Math.max(
      blockedUntil,
      typeof saved === 'number' && Number.isFinite(saved) ? saved : 0
    )
    return retryAt > Date.now() ? retryAt : undefined
  }

  async function prepareCached(batchId: string, post: DownloadPost) {
    const targets = await useCase.prepare({
      tweetInfo: new TweetInfo(post),
      cacheOnly: true,
    })
    if (!targets) return false
    await downloadTasks.appendPreparedPost(batchId, targets)
    wakeDownloadQueue()
    return true
  }

  async function lookup(batchId: string, sourceId?: number) {
    const retryAt = await getLookupRetryAt()
    if (retryAt) return retryAt
    const posts = await downloadTasks.beginLookup(batchId)
    if (!posts.length) return
    let transactionIdProvider =
      sourceId === undefined ? undefined : tabTransactionIdProvider(sourceId)
    try {
      for (const post of posts) {
        if (await prepareCached(batchId, post)) continue
        if (!transactionIdProvider) {
          const xTabs = await tabs.query({
            url: ['https://x.com/*', 'https://mobile.x.com/*'],
          })
          const tab =
            xTabs.find(tab => tab.active && tab.id !== undefined) ??
            xTabs.find(tab => tab.id !== undefined)
          if (tab?.id === undefined)
            throw new Error(
              i18n(
                'Open an X tab to look up the remaining posts.',
                'downloadTasks'
              )
            )
          transactionIdProvider = tabTransactionIdProvider(tab.id)
        }
        const delay = nextLookupAt - Date.now()
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
        nextLookupAt = Date.now() + lookupInterval
        try {
          const targets = await useCase.prepare({
            tweetInfo: new TweetInfo(post),
            xTransactionIdProvider: transactionIdProvider,
            stopOnRateLimit: true,
          })
          if (targets) {
            await downloadTasks.appendPreparedPost(batchId, targets)
            wakeDownloadQueue()
          }
        } catch (error) {
          if (error instanceof InsufficientQuota) {
            blockedUntil =
              error.retryAt !== undefined && Number.isFinite(error.retryAt)
                ? Math.max(error.retryAt, Date.now())
                : Date.now() + defaultLookupCooldown
            await storage.local.set({ [lookupCooldownKey]: blockedUntil })
            return blockedUntil
          }
          await downloadTasks.appendPreparedPost(batchId, {
            post,
            error: errorMessage(error),
          })
        }
      }
    } finally {
      downloadTasks.finishPreparation(batchId)
    }
  }

  function queueLookup(id: string, sourceId?: number) {
    const request = lookupQueue.then(() => lookup(id, sourceId))
    lookupQueue = request.catch(() => undefined)
    return request
  }

  async function batchResult(id: string, retryAt?: number) {
    const progress = await downloadTasks.preparationProgress(id)
    return {
      ...(progress?.pendingLookup
        ? { pendingLookup: progress.pendingLookup }
        : {}),
      ...(retryAt ? { retryAt } : {}),
    }
  }

  return async ctx => {
    const result = requestSchema.validate(
      (ctx.message as { payload?: unknown }).payload
    )
    if (result.error)
      return ctx.response(makeErrorResponse('Invalid download task request.'))

    const request = result.value
    const reply = (payload: object) => ctx.response({ status: 'ok', payload })
    try {
      switch (request.command) {
        case 'list':
          return reply({
            groups: await downloadTasks.list(),
            lookupRetryAt: await getLookupRetryAt(),
          })
        case 'lookup':
          return reply(
            await batchResult(request.id, await queueLookup(request.id))
          )
        case 'preparation':
          return reply({
            progress: await downloadTasks.preparationProgress(request.id),
          })
        case 'preview': {
          const snapshot = await readPage(sourceTab(ctx.sender, request.tabId))
          const completed = await downloadTasks.completedPostIds(
            snapshot.posts.map(post => post.tweetId)
          )
          const posts = await Promise.all(
            snapshot.posts.map(async post => ({
              ...post,
              hasHistory:
                completed.has(post.tweetId) &&
                (await infra.downloadHistoryRepo.hasTweetId(post.tweetId))
                  .value === true,
              hasCachedMedia: await useCase.hasCachedMedia(post.tweetId),
            }))
          )
          return reply({ ...snapshot, posts })
        }
        case 'start': {
          const id = sourceTab(ctx.sender, request.tabId)
          const snapshot = await readPage(id)
          const selected = new Set(request.postIds)
          const posts = snapshot.posts.filter(post =>
            selected.has(post.tweetId)
          )
          if (
            !snapshot.supported ||
            snapshot.page !== request.page ||
            posts.length !== selected.size
          ) {
            throw new Error(
              'The X page changed. Reopen the batch download list.'
            )
          }

          const batchId = await downloadTasks.enqueue([], [], {
            id: request.id,
            total: posts.length,
            posts,
          })
          try {
            for (const { screenName, tweetId } of posts) {
              const post = { screenName, tweetId }
              try {
                await prepareCached(batchId, post)
              } catch (error) {
                await downloadTasks.appendPreparedPost(batchId, {
                  post,
                  error: errorMessage(error),
                })
              }
            }
          } finally {
            downloadTasks.finishPreparation(batchId)
          }
          const retryAt = request.lookup
            ? await queueLookup(batchId, id)
            : undefined
          return reply({
            id: batchId,
            ...(await batchResult(batchId, retryAt)),
          })
        }
        case 'control':
          try {
            await downloadTasks.control(request.id, request.action)
            return reply({})
          } finally {
            wakeDownloadQueue()
          }
      }
    } catch (error) {
      return ctx.response(makeErrorResponse(errorMessage(error)))
    }
  }
}
