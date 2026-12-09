import { InsufficientQuota } from '#domain/useCases/fetchTweetSolution'
import type {
  DownloadTaskGroup,
  DownloadTaskTarget,
} from '#domain/valueObjects/downloadTask'
import type { DownloadTaskRequest } from '#libs/webExtMessage/messages/downloadTasks'
import { toSuccessResult } from '#utils/result'
import {
  DownloadTweetMedia,
  type InfraProvider,
} from '../../applicationUseCases/downloadTweetMedia'
import { ManageDownloadTasks } from '../../applicationUseCases/manageDownloadTasks'
import { downloadTasks, wakeDownloadQueue } from '../downloadTasks'
import { downloadTaskMessageHandler } from './downloadTasks'
import { storage, tabs } from 'webextension-polyfill'

jest.mock('../downloadTasks', () => ({
  downloadTasks: {
    enqueue: jest.fn().mockResolvedValue('batch-id'),
    appendPreparedPost: jest.fn(),
    finishPreparation: jest.fn(),
    beginLookup: jest.fn(),
    completedPostIds: jest.fn(),
    preparationProgress: jest.fn(),
    list: jest.fn(),
  },
  wakeDownloadQueue: jest.fn(),
}))

afterEach(() => jest.restoreAllMocks())

test('wakes the download queue while a later post is still being prepared', async () => {
  const page = 'https://x.com/home'
  const posts = [
    { screenName: 'alice', tweetId: '10' },
    { screenName: 'alice', tweetId: '11' },
  ]
  const files = posts.map(post => ({
    post,
    filename: `${post.tweetId}.jpg`,
    url: 'https://pbs.twimg.com/media/fixture.jpg',
    saveAs: false,
  }))
  const slowStarted = Promise.withResolvers<void>()
  const slow = Promise.withResolvers<DownloadTaskTarget[]>()
  jest
    .spyOn(tabs, 'get')
    .mockResolvedValue({ id: 7, url: page } as Awaited<
      ReturnType<typeof tabs.get>
    >)
  jest
    .spyOn(tabs, 'sendMessage')
    .mockResolvedValue({ page, supported: true, posts })
  jest
    .spyOn(DownloadTweetMedia.prototype, 'prepare')
    .mockResolvedValueOnce([files[0]])
    .mockImplementationOnce(() => {
      slowStarted.resolve()
      return slow.promise
    })

  const response = jest.fn()
  const running = downloadTaskMessageHandler({} as InfraProvider)({
    message: {
      payload: { command: 'start', tabId: 7, page, postIds: ['10', '11'] },
    },
    sender: {},
    response,
  })

  try {
    await slowStarted.promise
    expect(wakeDownloadQueue).toHaveBeenCalled()
    expect(downloadTasks.appendPreparedPost).toHaveBeenCalledTimes(1)
    expect(downloadTasks.appendPreparedPost).toHaveBeenCalledWith('batch-id', [
      files[0],
    ])
    expect(response).not.toHaveBeenCalled()
  } finally {
    slow.resolve([files[1]])
    await running
  }
  expect(response).toHaveBeenCalledWith({
    status: 'ok',
    payload: { id: 'batch-id' },
  })
  expect(downloadTasks.appendPreparedPost).toHaveBeenLastCalledWith(
    'batch-id',
    [files[1]]
  )
})

test('keeps cache misses pending when the user starts a regular batch', async () => {
  const page = 'https://x.com/home'
  const post = { screenName: 'alice', tweetId: '10' }
  jest
    .spyOn(tabs, 'get')
    .mockResolvedValue({ id: 7, url: page } as Awaited<
      ReturnType<typeof tabs.get>
    >)
  jest
    .spyOn(tabs, 'sendMessage')
    .mockResolvedValue({ page, supported: true, posts: [post] })
  const prepare = jest
    .spyOn(DownloadTweetMedia.prototype, 'prepare')
    .mockResolvedValue(undefined)
  jest.mocked(downloadTasks.preparationProgress).mockResolvedValue({
    total: 1,
    processed: 0,
    interrupted: false,
    pendingLookup: 1,
  })

  const response = jest.fn()
  await downloadTaskMessageHandler({} as InfraProvider)({
    message: { payload: { command: 'start', tabId: 7, page, postIds: ['10'] } },
    sender: {},
    response,
  })

  expect(prepare).toHaveBeenCalledWith(
    expect.objectContaining({ cacheOnly: true })
  )
  expect(response).toHaveBeenCalledWith({
    status: 'ok',
    payload: { id: 'batch-id', pendingLookup: 1 },
  })
})

test('the preview ignores an old history entry when task completion cannot confirm it', async () => {
  const page = 'https://x.com/home'
  const posts = [
    { screenName: 'alice', tweetId: '10' },
    { screenName: 'alice', tweetId: '11' },
  ]
  jest
    .spyOn(tabs, 'get')
    .mockResolvedValue({ id: 7, url: page } as Awaited<
      ReturnType<typeof tabs.get>
    >)
  jest
    .spyOn(tabs, 'sendMessage')
    .mockResolvedValue({ page, supported: true, posts })
  jest
    .spyOn(DownloadTweetMedia.prototype, 'hasCachedMedia')
    .mockResolvedValue(true)
  jest.mocked(downloadTasks.completedPostIds).mockResolvedValue(new Set(['11']))
  const hasTweetId = jest.fn().mockResolvedValue(toSuccessResult(true))
  const handler = downloadTaskMessageHandler({
    downloadHistoryRepo: { hasTweetId },
  } as unknown as InfraProvider)
  const response = jest.fn()

  await handler({
    message: { payload: { command: 'preview', tabId: 7 } },
    sender: {},
    response,
  })

  expect(response).toHaveBeenCalledWith({
    status: 'ok',
    payload: {
      page,
      supported: true,
      posts: [
        { ...posts[0], hasHistory: false, hasCachedMedia: true },
        { ...posts[1], hasHistory: true, hasCachedMedia: true },
      ],
    },
  })
  expect(hasTweetId).toHaveBeenCalledTimes(1)
})

test('a 429 blocks lookup across batches and resuming prepares only the remaining posts', async () => {
  const page = 'https://x.com/home'
  const posts = ['10', '11', '12', '13'].map(tweetId => ({
    screenName: 'alice',
    tweetId,
  }))
  const files = posts.map(post => ({
    post,
    filename: `${post.tweetId}.jpg`,
    url: 'https://pbs.twimg.com/media/fixture.jpg',
    saveAs: false,
  }))
  const groups = new Map<string, DownloadTaskGroup>()
  const manager = new ManageDownloadTasks(
    {
      list: async () => structuredClone([...groups.values()]),
      get: async id => structuredClone(groups.get(id)),
      save: async group => {
        groups.set(group.id, structuredClone(group))
      },
    },
    {
      start: jest.fn(),
      inspect: jest.fn(),
      pause: jest.fn(),
      resume: jest.fn(),
    },
    async () => 'session'
  )
  jest
    .mocked(downloadTasks.enqueue)
    .mockImplementation(manager.enqueue.bind(manager))
  jest
    .mocked(downloadTasks.appendPreparedPost)
    .mockImplementation(manager.appendPreparedPost.bind(manager))
  jest
    .mocked(downloadTasks.beginLookup)
    .mockImplementation(manager.beginLookup.bind(manager))
  jest
    .mocked(downloadTasks.finishPreparation)
    .mockImplementation(manager.finishPreparation.bind(manager))
  jest
    .mocked(downloadTasks.preparationProgress)
    .mockImplementation(manager.preparationProgress.bind(manager))
  jest.mocked(downloadTasks.list).mockImplementation(manager.list.bind(manager))

  let now = 1_000_000
  const retryAt = now + 30_000
  jest.spyOn(Date, 'now').mockImplementation(() => now)
  const settings: Record<string, unknown> = {}
  jest.spyOn(storage.local, 'get').mockResolvedValue(settings)
  jest.spyOn(storage.local, 'set').mockImplementation(async values => {
    Object.assign(settings, values)
  })
  const tab = { id: 7, url: page } as Awaited<ReturnType<typeof tabs.get>>
  jest.spyOn(tabs, 'get').mockResolvedValue(tab)
  jest.spyOn(tabs, 'query').mockResolvedValue([tab])
  jest
    .spyOn(tabs, 'sendMessage')
    .mockResolvedValue({ page, supported: true, posts })
  const networkPosts: string[] = []
  jest
    .spyOn(DownloadTweetMedia.prototype, 'prepare')
    .mockImplementation(async ({ cacheOnly, tweetInfo }) => {
      const id = tweetInfo.tweetId
      if (id === '10') return [files[0]]
      if (cacheOnly) return
      networkPosts.push(id)
      if (now < retryAt)
        throw new InsufficientQuota('Rate limited', { retryAt })
      now += 1000
      return files.filter(file => file.post.tweetId === id)
    })
  const handler = downloadTaskMessageHandler({} as InfraProvider)
  const send = async (payload: DownloadTaskRequest) => {
    const response = jest.fn()
    await handler({ message: { payload }, sender: {}, response })
    return response.mock.calls[0][0]
  }
  const id = crypto.randomUUID()

  expect(
    await send({
      command: 'start',
      page,
      tabId: 7,
      postIds: ['10', '11', '12'],
      id,
      lookup: true,
    })
  ).toEqual({ status: 'ok', payload: { id, pendingLookup: 2, retryAt } })
  expect(await send({ command: 'lookup', id })).toEqual({
    status: 'ok',
    payload: { pendingLookup: 2, retryAt },
  })
  const otherBatchId = crypto.randomUUID()
  expect(
    await send({
      command: 'start',
      page,
      tabId: 7,
      postIds: ['13'],
      id: otherBatchId,
      lookup: true,
    })
  ).toEqual({
    status: 'ok',
    payload: { id: otherBatchId, pendingLookup: 1, retryAt },
  })
  expect(networkPosts).toEqual(['11'])
  expect(
    (await manager.list())
      .find(group => group.id === id)
      ?.files.map(file => file.post.tweetId)
  ).toEqual(['10'])

  now = retryAt
  expect(await send({ command: 'lookup', id })).toEqual({
    status: 'ok',
    payload: {},
  })
  expect(networkPosts).toEqual(['11', '11', '12'])
  expect(
    (await manager.list())
      .find(group => group.id === id)
      ?.files.map(file => file.post.tweetId)
  ).toEqual(['10', '11', '12'])
})
