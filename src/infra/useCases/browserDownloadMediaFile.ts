/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import BrowserDownloadDispatched from '#domain/events/BrowserDownloadDispatched'
import BrowserDownloadIsFailed from '#domain/events/BrowserDownloadFailed'
import type {
  DownloadMediaFileCommand,
  DownloadMediaFileUseCase,
} from '#domain/useCases/downloadMediaFile'
import { DownloadConfig } from '#domain/valueObjects/downloadConfig'
import type { DownloadTransfer } from '#domain/valueObjects/downloadTask'
import type { TweetInfo } from '#domain/valueObjects/tweetInfo'
import ConflictAction from '#enums/ConflictAction'
import { sanitizeFilenameUnicode } from '#helpers/filename'
import { downloadConfigToBrowserDownloadOptions } from '#mappers/downloadConfig'
import { downloads, runtime } from 'webextension-polyfill'

export class BrowserDownloadMediaFile implements DownloadMediaFileUseCase {
  #ok: boolean
  #events: IDomainEvent[]

  readonly askWhereToSave: boolean
  readonly targetTweet: TweetInfo

  constructor(targetTweet: TweetInfo, askWhereToSave: boolean) {
    this.targetTweet = targetTweet
    this.askWhereToSave = askWhereToSave
    this.#events = []
    this.#ok = true
  }

  get isOk() {
    return this.#ok
  }

  get events() {
    return this.#events
  }

  /**
   * @fires BrowserDownloadDispatched - When the download operation is dispatched successfully.
   * @fires BrowserDownloadFailed - When the download operation is failed.
   */
  async process(command: DownloadMediaFileCommand): Promise<DownloadTransfer> {
    const target = command.target.toJSON()
    const config = new DownloadConfig({
      conflictAction: ConflictAction.Overwrite,
      saveAs: this.askWhereToSave,
      ...target,
      filename: sanitizeFilenameUnicode(target.filename),
    })

    let downloadId: number | undefined
    let failure: unknown
    try {
      downloadId = await downloads.download(
        downloadConfigToBrowserDownloadOptions(config)
      )
    } catch (error) {
      failure = error
    }

    if (isDownloadFailed(downloadId)) {
      const reason =
        failure instanceof Error
          ? failure
          : typeof failure === 'string'
            ? failure
            : (runtime.lastError?.message ?? 'Failed to download')
      this.#events.push(
        new BrowserDownloadIsFailed({
          reason,
          config: config,
          tweetInfo: this.targetTweet,
        })
      )
      this.#ok = false
      return {
        state: 'failed',
        error: typeof reason === 'string' ? reason : reason.message,
      }
    }

    this.#events.push(
      new BrowserDownloadDispatched({
        id: downloadId,
        config: config,
        tweetInfo: this.targetTweet,
      })
    )
    return { state: 'downloading', downloadId }
  }
}

/**
 * If the download api was failed downloadId would be `undefined` and lastError would be set.
 */
const isDownloadFailed = (
  downloadId: number | undefined
): downloadId is undefined => downloadId === undefined
