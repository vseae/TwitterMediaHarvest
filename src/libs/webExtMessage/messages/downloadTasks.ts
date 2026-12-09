/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type {
  DownloadPost,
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
  posts: (BrowsedMediaPost & { hasHistory: boolean })[]
}

type Commands = {
  preview: {
    params: { tabId: number }
    result: DownloadTaskPreview
  }
  start: {
    params: { tabId: number; page: string; postIds: string[] }
    result: { id: string }
  }
  list: {
    params: Record<never, never>
    result: { groups: DownloadTaskGroupView[] }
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
