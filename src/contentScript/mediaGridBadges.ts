/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { getText as i18n } from '#libs/i18n'
import { CheckDownloadHistoryMessage, sendMessage } from '#libs/webExtMessage'

const badgeClass = 'mh-downloaded-badge'
const positionedClass = 'mh-media-tile-positioned'

function removeBadge(tile: HTMLElement) {
  tile.querySelector(`:scope > .${badgeClass}`)?.remove()
  tile.classList.remove(positionedClass)
}

export class MediaGridBadges {
  private readonly checks = new Map<HTMLElement, { tweetId: string }>()

  update(tiles: Map<HTMLElement, string>) {
    for (const [tile, { tweetId }] of this.checks) {
      if (tiles.get(tile) === tweetId) continue
      this.checks.delete(tile)
      removeBadge(tile)
    }
    for (const [tile, tweetId] of tiles) {
      if (!this.checks.has(tile)) void this.check(tile, tweetId)
    }
  }

  refresh(changedTweetId?: string) {
    for (const [tile, { tweetId }] of this.checks) {
      if (changedTweetId === undefined || changedTweetId === tweetId)
        void this.check(tile, tweetId)
    }
  }

  private async check(tile: HTMLElement, tweetId: string) {
    const request = { tweetId }
    this.checks.set(tile, request)
    try {
      const response = await sendMessage(
        new CheckDownloadHistoryMessage(request)
      )
      if (
        this.checks.get(tile) !== request ||
        !tile.isConnected ||
        response.status !== 'ok'
      )
        return
      if (!response.payload.isExist) {
        removeBadge(tile)
        return
      }
      if (tile.querySelector(`:scope > .${badgeClass}`)) return
      if (getComputedStyle(tile).position === 'static')
        tile.classList.add(positionedClass)
      const badge = document.createElement('span')
      badge.className = badgeClass
      badge.textContent = i18n('Downloaded', 'downloadTasks')
      tile.append(badge)
    } catch {
      // Keep the existing badge if the background worker cannot be reached.
    }
  }
}
