/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { mountBatchDownloadPanel } from './batchDownloadPanel'
import { BrowsedMediaPosts, isBrowsedMediaPage } from './browsedMediaPosts'
import { capturedMedia } from './captureResponse'
import { isTwitter } from './utils/checker'

function observeBrowsedMediaPosts() {
  const browsed = new BrowsedMediaPosts()
  const batchPanel = mountBatchDownloadPanel()
  capturedMedia.addEventListener('cached', batchPanel.refreshMedia)

  const snapshot = () => {
    const url = new URL(location.href)
    url.hash = ''
    const posts = browsed.collect(
      url,
      document.querySelector('[data-testid="primaryColumn"]') ??
        document.querySelector('main')
    )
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
