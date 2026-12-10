/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { onDownloadHistoryChanged } from '#libs/downloadHistoryChanges'
import type { BrowsedMediaPost } from '#libs/webExtMessage/messages/downloadTasks'
import { mountBatchDownloadPanel } from './batchDownloadPanel'
import { BrowsedMediaPosts, isBrowsedMediaPage } from './browsedMediaPosts'
import { capturedMedia } from './captureResponse'
import { MediaGridDownloads } from './mediaGridDownloads'
import { isTwitter } from './utils/checker'

function observeBrowsedMediaPosts() {
  const browsed = new BrowsedMediaPosts()
  const batchPanel = mountBatchDownloadPanel()
  const gridDownloads = new MediaGridDownloads()
  capturedMedia.addEventListener('cached', batchPanel.refreshMedia)
  onDownloadHistoryChanged(({ tweetId }) => {
    gridDownloads.refresh(tweetId)
    batchPanel.refreshMedia()
  })

  const snapshot = () => {
    const url = new URL(location.href)
    url.hash = ''
    const mediaTiles = new Map<HTMLElement, BrowsedMediaPost>()
    const posts = browsed.collect(
      url,
      document.querySelector('[data-testid="primaryColumn"]') ??
        document.querySelector('main'),
      mediaTiles
    )
    gridDownloads.update(mediaTiles)
    const result = { page: url.href, supported: isBrowsedMediaPage(url), posts }
    batchPanel.update(result)
    return result
  }

  let frame = 0
  new MutationObserver(() => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      snapshot()
    })
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-href', 'href', 'src'],
  })
  window.addEventListener('popstate', snapshot)
  snapshot()

  return snapshot
}

export const readBrowsedMediaPosts = isTwitter()
  ? observeBrowsedMediaPosts()
  : undefined
