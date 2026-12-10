/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type { BrowsedMediaPost } from '#libs/webExtMessage/messages/downloadTasks'
import {
  articleHasMedia,
  parseTweetInfo,
  tweetPostSelector,
} from './utils/article'
import * as E from 'fp-ts/Either'

const getThumbnail = (element: ParentNode) =>
  element.querySelector<HTMLImageElement>(
    'img[src^="https://pbs.twimg.com/media/"], img[src^="https://pbs.twimg.com/"][src*="_video_thumb/"]'
  )?.src

export const isBrowsedMediaPage = (url: URL) =>
  /^\/(?:home|search|i\/bookmarks(?:\/\d+)?|\w+(?:\/media)?)\/?$/.test(
    url.pathname
  ) &&
  !/^\/(?:i|explore|notifications|messages|settings|compose)\/?$/.test(
    url.pathname
  )

export class BrowsedMediaPosts {
  private page = ''
  private posts = new Map<string, BrowsedMediaPost>()
  private seen = new WeakMap<Element, { page: string; tweetId: string }>()

  collect(
    url: URL,
    root: ParentNode | null,
    mediaTiles?: Map<HTMLElement, BrowsedMediaPost>
  ) {
    const page = url.pathname.replace(/\/$/, '') + url.search
    if (this.page !== page) {
      this.page = page
      this.posts.clear()
    }
    if (!root || !isBrowsedMediaPage(url)) return []

    for (const article of root.querySelectorAll<HTMLElement>(
      tweetPostSelector
    )) {
      if (!articleHasMedia(article)) continue
      const info = parseTweetInfo(article)
      if (E.isRight(info)) {
        const excerpt = article
          .querySelector('[data-testid="tweetText"]')
          ?.textContent?.trim()
          .slice(0, 180)
        this.remember(article, {
          ...info.right.toJSON(),
          excerpt,
          thumbnail: getThumbnail(article),
        })
      }
    }

    if (/^\/\w+\/media\/?$/.test(url.pathname)) {
      for (const link of root.querySelectorAll<HTMLElement>(
        'a[href*="/status/"], [role="link"][data-href*="/status/"]'
      )) {
        const tile = link.closest<HTMLElement>('[role="listitem"]') ?? link
        const href = URL.parse(
          link.getAttribute('href') ?? link.dataset.href ?? '',
          url
        )
        if (
          !href ||
          href.origin !== url.origin ||
          tile.parentElement?.closest(tweetPostSelector) ||
          (tile === link && link.matches(tweetPostSelector))
        )
          continue
        const match = /^\/(\w+)\/status\/(\d+)(\/(?:photo|video)\/\d+)?$/.exec(
          href.pathname
        )
        if (
          !match ||
          (!match[3] &&
            !link.querySelector('img[src*="pbs.twimg.com/media/"], video'))
        )
          continue
        const [, screenName, tweetId] = match
        const post = { screenName, tweetId, thumbnail: getThumbnail(link) }
        mediaTiles?.set(tile, post)
        this.remember(link, post)
      }
    }

    return [...this.posts.values()]
  }

  private remember(element: Element, post: BrowsedMediaPost) {
    const previous = this.seen.get(element)
    if (previous?.tweetId === post.tweetId && previous.page !== this.page)
      return
    this.seen.set(element, { page: this.page, tweetId: post.tweetId })
    this.posts.set(post.tweetId, post)
  }
}
