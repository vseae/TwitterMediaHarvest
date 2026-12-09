/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type { PropsOf } from './base'
import type { TweetInfo } from './tweetInfo'

export type DownloadPost = PropsOf<TweetInfo>

export type DownloadTaskTarget = {
  post: DownloadPost
  url: string
  filename: string
  saveAs: boolean
  backend?: 'aria2'
}

export type DownloadTaskState =
  | 'queued'
  | 'submitting'
  | 'downloading'
  | 'paused'
  | 'complete'
  | 'failed'
  | 'sent-to-aria2'

export type DownloadTransfer = {
  state: DownloadTaskState
  downloadId?: number
  canResume?: boolean
  error?: string
  bytesReceived?: number
  totalBytes?: number
}

export type DownloadTask = DownloadTaskTarget &
  DownloadTransfer & {
    id: string
    retrySession?: string
    previousDownloadIds?: number[]
  }

export type DownloadPreparationFailure = { post: DownloadPost; error: string }

export type DownloadTaskGroup = {
  id: string
  kind: 'batch' | 'single'
  createdAt: number
  runSession?: string
  files: DownloadTask[]
  preparationFailures: DownloadPreparationFailure[]
}

export type DownloadTaskGroupView = Omit<DownloadTaskGroup, 'runSession'> & {
  paused: boolean
}
export type DownloadTaskControl = 'pause' | 'resume' | 'retry'
