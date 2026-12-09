/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import {
  DownloadHistoryTweetUser,
  type DownloadHistoryTweetUserProps,
} from '#domain/valueObjects/downloadHistoryTweetUser'
import MediaType from '#enums/mediaType'
import { Entity, EntityId } from './base'

export class DownloadHistoryId extends EntityId<string> {}

type DownloadHistoryProps = {
  tweetUser: DownloadHistoryTweetUser
  mediaType: MediaType
  hashtags: string[]
  thumbnail?: string

  tweetTime: Date
  downloadTime: Date
}

export type DownloadHistoryDetails = Omit<
  DownloadHistoryProps,
  'downloadTime' | 'tweetUser'
> & {
  tweetId: string
  tweetUser: DownloadHistoryTweetUserProps
}

export class DownloadHistory extends Entity<
  DownloadHistoryId,
  DownloadHistoryProps
> {
  static fromCompletedPost({
    tweetId,
    tweetUser,
    ...details
  }: DownloadHistoryDetails) {
    return new DownloadHistory(new DownloadHistoryId(tweetId), {
      ...details,
      tweetUser: new DownloadHistoryTweetUser(tweetUser),
      downloadTime: new Date(),
    })
  }
}
