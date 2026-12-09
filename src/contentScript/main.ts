/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { FeatureSettingsRepository } from '#infra/repositories/featureSettings'
import { LocalExtensionStorageProxy } from '#infra/storageProxy'
import { sendMessage } from '#libs/webExtMessage'
import { WebExtAction } from '#libs/webExtMessage/messages/base'
import {
  CaptureResponseMessage,
  ResponseType,
} from '#libs/webExtMessage/messages/captureResponse'
import type { BrowsedMediaSnapshot } from '#libs/webExtMessage/messages/downloadTasks'
import { RequestTransactionIdMessage } from '#libs/webExtMessage/messages/requestTransactionId'
import { isErrorResult } from '#utils/result'
import {
  TweetDeckBetaKeyboardMonitor,
  TwitterKeyboardMonitor,
} from './KeyboardMonitor'
import { mountBatchDownloadPanel } from './batchDownloadPanel'
import { BrowsedMediaPosts, isBrowsedMediaPage } from './browsedMediaPosts'
import './main.sass'
import TweetDeckBetaObserver from './observers/TweetDeckBetaObserver'
import TwitterMediaObserver from './observers/TwitterMediaObserver'
import { isBetaTweetDeck, isTwitter } from './utils/checker'
import { runtime } from 'webextension-polyfill'

/**
 * Firefox-specific function to clone objects between privileged and unprivileged contexts
 *
 * @platform Firefox
 * @browser Firefox
 * @see {@link https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Sharing_objects_with_page_scripts#cloneinto | Firefox docs}
 */
declare function cloneInto<T>(
  object: T,
  targetScope: object,
  options?: { cloneFunctions?: boolean; wrapReflectors?: boolean }
): T

export const featureSettingsRepo = new FeatureSettingsRepository(
  new LocalExtensionStorageProxy()
)

const useObserver = (revealNsfw: boolean) => {
  if (isTwitter()) return new TwitterMediaObserver(revealNsfw)
  if (isBetaTweetDeck()) return new TweetDeckBetaObserver(revealNsfw)
  return new TwitterMediaObserver(revealNsfw)
}

const useKeboardMonitor = () => {
  if (isTwitter()) return new TwitterKeyboardMonitor()
  if (isBetaTweetDeck()) return new TweetDeckBetaKeyboardMonitor()
  return new TwitterKeyboardMonitor()
}

const monitorKeyboardByFlag = (() => {
  let hasMonitored = false
  return (flag: boolean) => {
    if (!flag || hasMonitored) return
    const kbMonitor = useKeboardMonitor()
    if (!kbMonitor) return
    hasMonitored = true
    window.addEventListener('keyup', e => kbMonitor.handleKeyUp(e))
    window.addEventListener('keydown', e => kbMonitor.handleKeyDown(e))
  }
})()

featureSettingsRepo
  .get()
  .then(feature => {
    monitorKeyboardByFlag(feature.keyboardShortcut)
    return feature
  })
  .then(feature => {
    const observer = useObserver(feature.autoRevealNsfw)
    if (!observer) return

    window.addEventListener(
      'focus',
      (() => {
        let hasFocused = false
        return () => {
          monitorKeyboardByFlag(feature.keyboardShortcut)
          observer.initialize()
          if (!hasFocused) {
            observer.observeRoot()
            hasFocused = true
          }
        }
      })()
    )

    observer.observeRoot()
    return feature
  })

type ResponseTypeCriteria = {
  type: ResponseType
  endpoint: string
}

const responseTypeCriterias: ResponseTypeCriteria[] = [
  { type: ResponseType.TweetDetail, endpoint: 'TweetDetail' },
  { type: ResponseType.TweetResultByRestId, endpoint: 'TweetResultByRestId' },
  { type: ResponseType.UserTweets, endpoint: 'UserTweets' },
  { type: ResponseType.UserMedia, endpoint: 'UserMedia' },
  { type: ResponseType.HomeTimeline, endpoint: 'HomeTimeline' },
  { type: ResponseType.HomeLatestTimeline, endpoint: 'HomeLatestTimeline' },
  { type: ResponseType.UserArticlesTweets, endpoint: 'UserArticlesTweets' },
  { type: ResponseType.UserTweetsAndReplies, endpoint: 'UserTweetsAndReplies' },
  { type: ResponseType.UserHighlightsTweets, endpoint: 'UserHighlightsTweets' },
  { type: ResponseType.Bookmarks, endpoint: 'Bookmarks' },
  { type: ResponseType.Likes, endpoint: 'Likes' },
  {
    type: ResponseType.CommunitiesExploreTimeline,
    endpoint: 'CommunitiesExploreTimeline',
  },
  {
    type: ResponseType.ListLatestTweetsTimeline,
    endpoint: 'ListLatestTweetsTimeline',
  },
  {
    type: ResponseType.SearchTimeline,
    endpoint: 'SearchTimeline',
  },
  {
    type: ResponseType.NotificationsDeviceFollow,
    endpoint: 'device_follow.json',
  },
]

const detectResponseTypeByEndpoint = (path: string): ResponseType => {
  for (const { type, endpoint } of responseTypeCriterias) {
    if (path.endsWith(endpoint)) return type
  }

  return ResponseType.Unknown
}

let refreshBatchMedia: (() => void) | undefined
document.addEventListener('mh:media-response', async e => {
  await sendMessage(
    new CaptureResponseMessage({
      type: detectResponseTypeByEndpoint(e.detail.path),
      body: e.detail.body,
    })
  )
  refreshBatchMedia?.()
})

let getBrowsedMedia: (() => BrowsedMediaSnapshot) | undefined
if (isTwitter()) {
  const browsed = new BrowsedMediaPosts()
  const batchPanel = mountBatchDownloadPanel()
  refreshBatchMedia = batchPanel.refreshMedia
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

  getBrowsedMedia = snapshot
}

runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (
    (message as { action?: string } | null)?.action ===
    WebExtAction.ReadBrowsedMediaPosts
  ) {
    sendResponse(
      getBrowsedMedia?.() ?? { page: '', supported: false, posts: [] }
    )
    return true
  }
  const messageResult = RequestTransactionIdMessage.validate(message)
  if (isErrorResult(messageResult)) return true

  const txIdMessage = messageResult.value
  const uuid = self.crypto.randomUUID()

  document.addEventListener(
    'mh:tx-id:response',
    function responseTxId(ev: CustomEvent<MediaHarvest.TxIdResponseDetail>) {
      const { uuid: respUUID, value } = ev.detail
      if (respUUID !== uuid) return

      sendResponse(txIdMessage.makeResponse(true, { transactionId: value }))

      document.removeEventListener('mh:tx-id:response', responseTxId)
    }
  )

  const { method, path } = txIdMessage.payload
  document.dispatchEvent(
    new CustomEvent<MediaHarvest.TxIdRequestDetail>('mh:tx-id:request', {
      detail: makePageScriptSharedObject({
        uuid,
        method,
        path,
      }),
    })
  )

  return true
})

/**
 * Creates a shared object that can be accessed by page scripts
 *
 * @see {@link https://stackoverflow.com/questions/18744224/triggering-a-custom-event-with-attributes-from-a-firefox-extension | Stackoverflow thread}
 * @see {@link https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Sharing_objects_with_page_scripts#cloneinto | Firefox docs}
 */
function makePageScriptSharedObject<T>(
  object: T,
  options?: { cloneFunctions?: boolean; wrapReflectors?: boolean }
): T {
  if (__FIREFOX__) {
    return cloneInto(object, window, options)
  }

  return object
}
