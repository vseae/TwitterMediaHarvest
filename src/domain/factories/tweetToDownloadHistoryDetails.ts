/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type { DownloadHistoryDetails } from '#domain/entities/downloadHistory'
import type { Tweet } from '#domain/valueObjects/tweet'
import type { Factory } from './base'

export const tweetToDownloadHistoryDetails: Factory<
  Tweet,
  DownloadHistoryDetails
> = tweet => {
  const thumbnail = tweet.images
    // Use first image as history thumbnail
    .find(media => media.mapBy(props => props.index) === 0)
    ?.getVariantUrl('thumb')

  const { id, hashtags, createdAt } = tweet.mapBy(props => ({
    id: props.id,
    hashtags: props.hashtags,
    createdAt: props.createdAt,
  }))

  return {
    tweetId: id,
    mediaType: tweet.mediaType,
    hashtags: hashtags,
    tweetTime: createdAt,
    thumbnail: thumbnail,
    tweetUser: tweet.user.mapBy(({ userId, displayName, screenName }) => ({
      userId,
      displayName,
      screenName,
    })),
  }
}
