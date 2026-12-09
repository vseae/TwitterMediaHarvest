/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import Aria2DownloadIsDispatched from '#domain/events/Aria2DownloadIsDispatched'
import type {
  DownloadMediaFileCommand,
  DownloadMediaFileUseCase,
} from '#domain/useCases/downloadMediaFile'
import type { DownloadTransfer } from '#domain/valueObjects/downloadTask'
import type { TweetInfo } from '#domain/valueObjects/tweetInfo'
import { Aria2DownloadMessage, sendExternalMessage } from '#libs/webExtMessage'

export class Aria2DownloadMediaFile implements DownloadMediaFileUseCase {
  #isOk: boolean
  readonly events: IDomainEvent[]
  readonly targetTweet: TweetInfo

  constructor(targetTweet: TweetInfo) {
    this.targetTweet = targetTweet
    this.#isOk = true
    this.events = []
  }

  get isOk() {
    return this.#isOk
  }

  async process(command: DownloadMediaFileCommand): Promise<DownloadTransfer> {
    const payload = command.target.mapBy(props => ({
      filename: props.filename,
      url: props.url,
    }))
    const message = new Aria2DownloadMessage({
      ...payload,
      referrer: 'https://x.com/i/web/status/' + this.targetTweet.tweetId,
    })
    try {
      const response = await sendExternalMessage(message)
      if (response?.status === 'error') throw new Error(response.reason)
      this.events.push(new Aria2DownloadIsDispatched())
      return { state: 'sent-to-aria2' }
    } catch (error) {
      this.#isOk = false
      return {
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }
}
