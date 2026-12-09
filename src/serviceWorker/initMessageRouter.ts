/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { getEventPublisher } from '#infra/eventPublisher'
import { Aria2DownloadMediaFile } from '#infra/useCases/aria2DownloadMediaFile'
import { BrowserDownloadMediaFile } from '#infra/useCases/browserDownloadMediaFile'
import { WebExtAction } from '#libs/webExtMessage'
import {
  createNativeFetchTweetSolution,
  downloadHistoryRepo,
  downloadSettingsRepo,
  featureSettingsRepo,
  filenameSettingsRepo,
  tweetResponseCache,
} from '#provider'
import type { InfraProvider } from '../applicationUseCases/downloadTweetMedia'
import { downloadTasks, wakeDownloadQueue } from './downloadTasks'
import captureResponseHandler from './messageHandlers/captureResponse'
import checkDownloadHistoryHandler from './messageHandlers/checkDownloadHistory'
import downloadMessageHandler from './messageHandlers/downloadMediaHandler'
import { downloadTaskMessageHandler } from './messageHandlers/downloadTasks'
import { type MessageRouter } from './messageRouter'

const eventPublisher = getEventPublisher()

const downloadInfra: InfraProvider = {
  eventPublisher,
  downloadHistoryRepo,
  downloadSettingsRepo,
  filenameSettingRepo: filenameSettingsRepo,
  featureSettingsRepo,
  downloaderBuilder: {
    aria2: params => new Aria2DownloadMediaFile(params.targetTweet),
    browser: params =>
      new BrowserDownloadMediaFile(params.targetTweet, params.shouldPrompt),
  },
  tweetCacheRepo: tweetResponseCache,
  solutionProvider: createNativeFetchTweetSolution,
  recordSingle: async files => {
    await downloadTasks.recordSingle(files)
    wakeDownloadQueue()
  },
}

export const initMessageRouter = (router: MessageRouter): MessageRouter =>
  router
    .route(WebExtAction.DownloadMedia, downloadMessageHandler(downloadInfra))
    .route(
      WebExtAction.DownloadTasks,
      downloadTaskMessageHandler(downloadInfra)
    )
    .route(
      WebExtAction.CheckDownloadHistory,
      checkDownloadHistoryHandler({
        downloadHistoryRepo,
        hasCompletedDownload: async id =>
          (await downloadTasks.completedPostIds([id])).has(id),
      })
    )
    .route(
      WebExtAction.CaptureResponse,
      captureResponseHandler({ tweetResponseCache })
    )
