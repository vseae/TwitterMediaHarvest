/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import downloadButtonSVG from '#assets/icons/twitter-download.svg'
import { getText as i18n } from '#libs/i18n'
import {
  CheckDownloadHistoryMessage,
  DownloadTweetMediaMessage,
  sendMessage,
} from '#libs/webExtMessage'
import type { BrowsedMediaPost } from '#libs/webExtMessage/messages/downloadTasks'
import { createElementFromHTML } from './utils/helper'

const positionedClass = 'mh-media-tile-positioned'

type TileDownload = {
  post: BrowsedMediaPost
  button: HTMLButtonElement
  badge: HTMLSpanElement
  historyCheck: number
}

export class MediaGridDownloads {
  private readonly controls = new Map<HTMLElement, TileDownload>()

  update(tiles: Map<HTMLElement, BrowsedMediaPost>) {
    for (const [tile, { post, button }] of this.controls) {
      const current = tiles.get(tile)
      if (
        current?.tweetId === post.tweetId &&
        current.screenName === post.screenName &&
        button.parentElement === tile
      )
        continue
      this.controls.delete(tile)
      button.remove()
      tile.classList.remove(positionedClass)
    }
    for (const [tile, post] of tiles) {
      if (!this.controls.has(tile)) this.mount(tile, post)
    }
  }

  refresh(changedTweetId?: string) {
    for (const control of this.controls.values()) {
      if (
        changedTweetId === undefined ||
        changedTweetId === control.post.tweetId
      )
        void this.checkHistory(control)
    }
  }

  private mount(tile: HTMLElement, post: BrowsedMediaPost) {
    if (getComputedStyle(tile).position === 'static')
      tile.classList.add(positionedClass)

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'mh-grid-download'
    button.title = i18n('Download', 'downloadTasks')
    button.setAttribute('aria-label', button.title)

    const icon = createElementFromHTML(downloadButtonSVG)
    icon.setAttribute('aria-hidden', 'true')
    const badge = document.createElement('span')
    badge.textContent = i18n('Downloaded', 'downloadTasks')
    badge.hidden = true
    button.append(icon, badge)

    const { tweetId, screenName } = post
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
    })
    button.addEventListener('click', async event => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (button.disabled) return
      button.disabled = true
      button.classList.remove('error')
      button.classList.add('downloading')
      try {
        const response = await sendMessage(
          new DownloadTweetMediaMessage({ tweetId, screenName })
        )
        if (response.status !== 'ok') button.classList.add('error')
      } catch {
        button.classList.add('error')
      } finally {
        button.disabled = false
        button.classList.remove('downloading')
      }
    })

    tile.append(button)
    const control = { post, button, badge, historyCheck: 0 }
    this.controls.set(tile, control)
    void this.checkHistory(control)
  }

  private async checkHistory(control: TileDownload) {
    const { post, button, badge } = control
    const historyCheck = ++control.historyCheck
    try {
      const response = await sendMessage(
        new CheckDownloadHistoryMessage({ tweetId: post.tweetId })
      )
      if (
        control.historyCheck !== historyCheck ||
        !button.isConnected ||
        response.status !== 'ok'
      )
        return
      const downloaded = response.payload.isExist
      badge.hidden = !downloaded
      button.classList.toggle('downloaded', downloaded)
      button.setAttribute(
        'aria-label',
        downloaded ? `${badge.textContent} · ${button.title}` : button.title
      )
    } catch {
      // Keep the current history state if the background worker cannot be reached.
    }
  }
}
