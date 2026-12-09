/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type { DomainEventPublisher } from '#domain/eventPublisher'
import TweetApiFailed from '#domain/events/TweetApiFailed'
import TweetParsingFailed from '#domain/events/TweetParsingFailed'
import { tweetToDownloadHistoryDetails } from '#domain/factories/tweetToDownloadHistoryDetails'
import { tweetToAvailableTweetMediaFiles } from '#domain/factories/tweetToTweetMediaFiles'
import { ICache } from '#domain/repositories/cache'
import type { IDownloadHistoryRepository } from '#domain/repositories/downloadHistory'
import type {
  ISettingsRepository,
  ISettingsVORepository,
} from '#domain/repositories/settings'
import type { AsyncUseCase } from '#domain/useCases/base'
import type { DownloadMediaFileUseCaseBuilder } from '#domain/useCases/downloadMediaFile'
import type {
  FetchTweetSolution,
  SolutionStatistics,
  TransactionIdProvider,
} from '#domain/useCases/fetchTweetSolution'
import {
  FetchTweetSolutionError,
  InsufficientQuota,
  NoValidSolutionToken,
  TweetIsNotFound,
  TweetProcessingError,
  isTransactionIdConsumer,
} from '#domain/useCases/fetchTweetSolution'
import { DownloadTarget } from '#domain/valueObjects/downloadTarget'
import type {
  DownloadTaskTarget,
  DownloadTransfer,
} from '#domain/valueObjects/downloadTask'
import type { FilenameSetting } from '#domain/valueObjects/filenameSetting'
import { Tweet } from '#domain/valueObjects/tweet'
import type { TweetInfo } from '#domain/valueObjects/tweetInfo'
import type { TweetMediaFile } from '#domain/valueObjects/tweetMediaFile'
import { TweetWithContent } from '#domain/valueObjects/tweetWithContent'
import { setDuration } from '#helpers/time'
import type { DownloadSettings, FeatureSettings } from '#schema'
import { isErrorResult, isSuccessResult } from '#utils/result'
import { metrics } from '@sentry/browser'

type DownloadTweetMediaCommand = {
  tweetInfo: TweetInfo
  xTransactionIdProvider?: TransactionIdProvider
  stopOnRateLimit?: boolean
}

type PrepareDownloadCommand = DownloadTweetMediaCommand & {
  cacheOnly?: boolean
}

export type DownloaderBuilderMap = {
  browser: DownloadMediaFileUseCaseBuilder
  aria2: DownloadMediaFileUseCaseBuilder
}

export type InfraProvider = {
  downloadHistoryRepo: IDownloadHistoryRepository
  filenameSettingRepo: ISettingsVORepository<FilenameSetting>
  downloadSettingsRepo: ISettingsRepository<DownloadSettings>
  featureSettingsRepo: ISettingsRepository<FeatureSettings>
  tweetCacheRepo: ICache<TweetWithContent> | ICache<Tweet>
  downloaderBuilder: DownloaderBuilderMap
  eventPublisher: DomainEventPublisher
  solutionProvider: () => FetchTweetSolution
  recordSingle?: (
    files: (DownloadTaskTarget & DownloadTransfer)[]
  ) => Promise<unknown>
}

export class DownloadTweetMedia implements AsyncUseCase<
  DownloadTweetMediaCommand,
  boolean
> {
  constructor(readonly infra: InfraProvider) {}

  async process(command: DownloadTweetMediaCommand): Promise<boolean> {
    const { tweetInfo } = command
    if (__METRICS__) metrics.count('usecase.downloadTweetMedia.invoked', 1)
    const cached = await this.getCachedTweet(tweetInfo.tweetId)
    if (cached) {
      if (__METRICS__) metrics.count('usecase.downloadTweetMedia.cacheHit', 1)
      return this.processDownload(tweetInfo, cached)
    }

    if (__METRICS__) metrics.count('usecase.downloadTweetMedia.cacheMiss', 1)
    const tweetResult = await this.fetchTweet(command)
    return isErrorResult(tweetResult)
      ? this.failDownload(tweetResult.error, tweetInfo)
      : this.processDownload(tweetInfo, tweetResult.value)
  }

  async hasCachedMedia(tweetId: string): Promise<boolean> {
    const tweet = await this.getCachedTweet(tweetId)
    return !!tweet && (await this.availableMediaFiles(tweet)).length > 0
  }

  async prepare(
    command: PrepareDownloadCommand
  ): Promise<DownloadTaskTarget[] | undefined> {
    const { tweetInfo } = command
    let tweet = await this.getCachedTweet(tweetInfo.tweetId)
    let targets = tweet ? await this.createDownloadTargets(tweet) : []
    if (!tweet || targets.length === 0) {
      if (command.cacheOnly) return
      const result = await this.fetchTweet(command)
      if (isErrorResult(result)) throw result.error
      tweet = result.value
      targets = await this.createDownloadTargets(tweet)
    }
    if (targets.length === 0)
      throw new Error('No downloadable files were found.')
    return targets.map((target, index) => ({
      ...target.toJSON(),
      post: tweetInfo.toJSON(),
      saveAs: false,
      ...(index === 0 ? this.historyForPost(tweet, tweetInfo) : {}),
    }))
  }

  private async fetchTweet({
    tweetInfo,
    xTransactionIdProvider,
    stopOnRateLimit,
  }: DownloadTweetMediaCommand) {
    const solution = this.infra.solutionProvider()
    const solutionDuration = setDuration()
    const tweetResult = isTransactionIdConsumer(solution)
      ? await solution.process({
          tweetId: tweetInfo.tweetId,
          transactionIdProvider: xTransactionIdProvider,
          stopOnRateLimit,
        })
      : await solution.process({
          tweetId: tweetInfo.tweetId,
          stopOnRateLimit,
        })

    if (__METRICS__) {
      metrics.count(
        isSuccessResult(tweetResult)
          ? 'usecase.downloadTweetMedia.solution.success'
          : 'usecase.downloadTweetMedia.solution.failed',
        1
      )
      metrics.distribution(
        'usecase.downloadTweetMedia.solution.duration',
        solutionDuration.end(),
        { unit: 'millisecond' }
      )
    }
    await this.infra.eventPublisher.publishAll(...solution.events)
    await this.reportSolutionStatistics(solution.statistics)

    return tweetResult
  }

  private async getCachedTweet(tweetId: string) {
    const { value: tweet } = await this.infra.tweetCacheRepo.get(tweetId)
    if (!tweet) return undefined

    if (__DEV__)
      // eslint-disable-next-line no-console
      console.debug(`Get tweet from injection cache (id: ${tweet.id})`)

    return tweet instanceof Tweet ? tweet : tweet.mapBy(props => props.tweet)
  }

  private async processDownload(tweetInfo: TweetInfo, tweet: Tweet) {
    const { downloader, enableAria2, askWhereToSave } =
      await this.buildDownloader(tweetInfo)
    const targets = await this.createDownloadTargets(tweet)

    const results = await Promise.allSettled(
      targets.map(target => downloader.process({ target }))
    )
    if (this.infra.recordSingle && targets.length) {
      const files = results.map(
        (result, index): DownloadTaskTarget & DownloadTransfer => {
          const attempt =
            result.status === 'fulfilled'
              ? result.value
              : { state: 'failed' as const, error: String(result.reason) }
          return {
            ...targets[index].toJSON(),
            ...(attempt ?? {
              state: 'failed',
              error: 'The downloader did not confirm this file.',
            }),
            post: tweetInfo.toJSON(),
            saveAs: askWhereToSave,
            backend: enableAria2 ? 'aria2' : undefined,
            ...(index === 0 ? this.historyForPost(tweet, tweetInfo) : {}),
          }
        }
      )
      if (files.length) {
        try {
          await this.infra.recordSingle(files)
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error(error)
        }
      }
    }

    await this.infra.eventPublisher.publishAll(...downloader.events)
    if (__METRICS__)
      if (downloader.isOk) {
        metrics.count('usecase.downloadTweetMedia.success', 1)
      } else {
        metrics.count('usecase.downloadTweetMedia.failed', 1, {
          attributes: { tweetId: tweetInfo.tweetId },
        })
      }

    return downloader.isOk
  }

  private async createDownloadTargets(tweet: Tweet) {
    const filenameSetting = await this.infra.filenameSettingRepo.get()
    return (await this.availableMediaFiles(tweet)).map(
      tweetMediaFileToDownloadTargetWithFilenameSettting(filenameSetting)
    )
  }

  private async availableMediaFiles(tweet: Tweet) {
    const { includeVideoThumbnail } = await this.infra.featureSettingsRepo.get()
    const thumbnaildShouldBeIncluded = (mediaFile: TweetMediaFile) =>
      includeVideoThumbnail || !mediaFile.isThumbnail

    return tweetToAvailableTweetMediaFiles(tweet).filter(
      thumbnaildShouldBeIncluded
    )
  }

  private async failDownload(
    error: FetchTweetSolutionError,
    tweetInfo: TweetInfo
  ) {
    if (error instanceof NoValidSolutionToken) {
      const errorCode = ensureErrorHasCode(error?.cause) ?? 401
      await this.infra.eventPublisher.publish(
        new TweetApiFailed(tweetInfo, errorCode)
      )
    } else if (error instanceof TweetIsNotFound) {
      const errorCode = ensureErrorHasCode(error?.cause) ?? 404
      await this.infra.eventPublisher.publish(
        new TweetApiFailed(tweetInfo, errorCode)
      )
    } else if (error instanceof InsufficientQuota) {
      if (error.isInternalControl === false)
        await this.infra.eventPublisher.publish(
          new TweetApiFailed(tweetInfo, 429)
        )
    } else if (error instanceof TweetProcessingError) {
      await this.infra.eventPublisher.publish(new TweetParsingFailed(tweetInfo))
    } else {
      // TODO: Handle other errors
      // eslint-disable-next-line no-console
      console.error('An unexpected error occurred', error)
    }

    if (__METRICS__)
      metrics.count('usecase.downloadTweetMedia.failed', 1, {
        attributes: { error: error.name, tweetId: tweetInfo.tweetId },
      })

    return false
  }

  private historyForPost(tweet: Tweet, source: TweetInfo) {
    if (tweet.medias.some(media => !media.isThumbnail && !media.isAvailable)) {
      return { hasUnavailableMedia: true }
    }
    return {
      historyOnCompletion: {
        ...tweetToDownloadHistoryDetails(tweet),
        tweetId: source.tweetId,
      },
    }
  }

  private async buildDownloader(tweetInfo: TweetInfo) {
    const { enableAria2, askWhereToSave } =
      await this.infra.downloadSettingsRepo.get()

    const buildDownloaderWith = enableAria2
      ? this.infra.downloaderBuilder.aria2
      : this.infra.downloaderBuilder.browser

    return {
      downloader: buildDownloaderWith({
        targetTweet: tweetInfo,
        shouldPrompt: askWhereToSave,
      }),
      enableAria2,
      askWhereToSave,
    }
  }

  private async reportSolutionStatistics(statistics: SolutionStatistics) {
    // TODO: report statistics
    // eslint-disable-next-line no-console
    if (__DEV__) console.debug('Solution stats\n', JSON.stringify(statistics))
  }
}

const tweetMediaFileToDownloadTargetWithFilenameSettting =
  (filenameSetting: FilenameSetting) =>
  (mediaFile: TweetMediaFile): DownloadTarget =>
    new DownloadTarget({
      url: mediaFile.mapBy(props => props.source),
      filename: filenameSetting.makeFilename(mediaFile),
    })

/**
 * Ensures that the error cause has a numeric code property.
 * This is used to extract HTTP status codes or other error codes from various error objects.
 * @param cause The error cause to check
 * @returns The error code as a number, or undefined if no valid code is found
 */
const ensureErrorHasCode = (cause: unknown): number | undefined => {
  if (!cause) return undefined

  if (typeof cause === 'object') {
    // Check for code property
    if ('code' in cause && typeof cause.code === 'number') {
      return cause.code
    }

    // Check for statusCode property
    if ('statusCode' in cause && typeof cause.statusCode === 'number') {
      return cause.statusCode
    }
  }

  return undefined
}
