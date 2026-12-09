/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type {
  DownloadPost,
  DownloadPreparationProgress,
  DownloadTaskControl,
  DownloadTaskGroupView,
} from '#domain/valueObjects/downloadTask'
import { WebExtAction, type WebExtMessageErrorResponse } from './base'
import { runtime } from 'webextension-polyfill'

export type BrowsedMediaPost = DownloadPost & {
  excerpt?: string
  thumbnail?: string
}

export type BrowsedMediaSnapshot = {
  page: string
  supported: boolean
  posts: BrowsedMediaPost[]
}

export type DownloadTaskPreview = Omit<BrowsedMediaSnapshot, 'posts'> & {
  posts: (BrowsedMediaPost & { hasHistory: boolean; hasCachedMedia: boolean })[]
}

type BatchLookupResult = { pendingLookup?: number; retryAt?: number }

type Commands = {
  preview: {
    params: { tabId?: number }
    result: DownloadTaskPreview
  }
  start: {
    params: {
      tabId?: number
      page: string
      postIds: string[]
      id?: string
      lookup?: boolean
    }
    result: { id: string } & BatchLookupResult
  }
  lookup: {
    params: { id: string }
    result: BatchLookupResult
  }
  preparation: {
    params: { id: string }
    result: { progress?: DownloadPreparationProgress }
  }
  list: {
    params: Record<never, never>
    result: { groups: DownloadTaskGroupView[]; lookupRetryAt?: number }
  }
  control: {
    params: { id: string; action: DownloadTaskControl }
    result: Record<never, never>
  }
}

type CommandName = keyof Commands
export type DownloadTaskRequest<Name extends CommandName = CommandName> = {
  [Key in Name]: { command: Key } & Commands[Key]['params']
}[Name]

export async function requestDownloadTasks<Name extends CommandName>(
  command: Name,
  params: Commands[Name]['params']
): Promise<Commands[Name]['result']> {
  const response:
    | WebExtMessageErrorResponse
    | { status: 'ok'; payload: Commands[Name]['result'] } =
    await runtime.sendMessage({
      action: WebExtAction.DownloadTasks,
      payload: { command, ...params },
    })
  if (response.status === 'error') throw new Error(response.reason)
  return response.payload
}

export async function startBatchDownload(
  params: Omit<Commands['start']['params'], 'id'>,
  onProgress: (progress: DownloadPreparationProgress) => void
) {
  const id = crypto.randomUUID()
  let done = false
  let timer: ReturnType<typeof setTimeout>
  const poll = async () => {
    try {
      const { progress } = await requestDownloadTasks('preparation', { id })
      if (!done && progress) onProgress(progress)
    } catch {
      // The start request reports errors. A missed poll can wait for the next one.
    } finally {
      if (!done) timer = setTimeout(() => void poll(), 750)
    }
  }
  timer = setTimeout(() => void poll(), 750)
  try {
    return await requestDownloadTasks('start', { ...params, id })
  } finally {
    done = true
    clearTimeout(timer)
  }
}
