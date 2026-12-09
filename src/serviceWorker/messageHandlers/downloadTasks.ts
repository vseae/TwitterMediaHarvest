/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type {
  DownloadPreparationFailure,
  DownloadTaskTarget,
} from '#domain/valueObjects/downloadTask'
import { TweetInfo } from '#domain/valueObjects/tweetInfo'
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
import { tabs } from 'webextension-polyfill'

const tabId = Joi.number().integer().min(0).required()
const requestSchema = Joi.alternatives<DownloadTaskRequest>()
  .try(
    Joi.object({ command: Joi.valid('list').required() }),
    Joi.object({ command: Joi.valid('preview').required(), tabId }),
    Joi.object({
      command: Joi.valid('start').required(),
      tabId,
      page: Joi.string().uri({ scheme: 'https' }).required(),
      postIds: Joi.array()
        .items(Joi.string().pattern(/^\d+$/))
        .min(1)
        .unique()
        .required(),
    }),
    Joi.object({
      command: Joi.valid('control').required(),
      id: Joi.string().uuid().required(),
      action: Joi.valid('pause', 'resume', 'retry').required(),
    })
  )
  .required()

const readPage = async (id: number): Promise<BrowsedMediaSnapshot> => {
  const tab = await tabs.get(id)
  if (!tab.url || !/^https:\/\/(?:mobile\.)?x\.com\//.test(tab.url)) {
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

export const downloadTaskMessageHandler = (
  infra: InfraProvider
): MessageContextHandler => {
  const useCase = new DownloadTweetMedia(infra)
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
          return reply({ groups: await downloadTasks.list() })
        case 'preview': {
          const snapshot = await readPage(request.tabId)
          const posts = await Promise.all(
            snapshot.posts.map(async post => ({
              ...post,
              hasHistory:
                (await infra.downloadHistoryRepo.hasTweetId(post.tweetId))
                  .value === true,
            }))
          )
          return reply({ ...snapshot, posts })
        }
        case 'start': {
          const snapshot = await readPage(request.tabId)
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
              'The X page changed. Open a new preview from the Media Harvest menu.'
            )
          }

          const targets: DownloadTaskTarget[] = []
          const failures: DownloadPreparationFailure[] = []
          const transactionIdProvider = tabTransactionIdProvider(request.tabId)
          for (const { screenName, tweetId } of posts) {
            const post = { screenName, tweetId }
            try {
              targets.push(
                ...(await useCase.prepare({
                  tweetInfo: new TweetInfo(post),
                  xTransactionIdProvider: transactionIdProvider,
                }))
              )
            } catch (error) {
              failures.push({ post, error: errorMessage(error) })
            }
          }
          const id = await downloadTasks.enqueue(targets, failures)
          wakeDownloadQueue()
          return reply({ id })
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
