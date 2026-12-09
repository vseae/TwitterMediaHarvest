/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { onDownloadHistoryChanged } from '#libs/downloadHistoryChanges'
import { mountBatchDownloadPanel } from './batchDownloadPanel'
import { BrowsedMediaPosts, isBrowsedMediaPage } from './browsedMediaPosts'
import { capturedMedia } from './captureResponse'
import { MediaGridBadges } from './mediaGridBadges'
import { isTwitter } from './utils/checker'

function observeBrowsedMediaPosts() {
  const browsed = new BrowsedMediaPosts()
  const batchPanel = mountBatchDownloadPanel()
  const badges = new MediaGridBadges()
  capturedMedia.addEventListener('cached', batchPanel.refreshMedia)
  onDownloadHistoryChanged(({ tweetId }) => {
    badges.refresh(tweetId)
    batchPanel.refreshMedia()
  })

  const snapshot = () => {
    const url = new URL(location.href)
    url.hash = ''
    const mediaTiles = new Map<HTMLElement, string>()
    const posts = browsed.collect(
      url,
      document.querySelector('[data-testid="primaryColumn"]') ??
        document.querySelector('main'),
      mediaTiles
    )
    badges.update(mediaTiles)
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
