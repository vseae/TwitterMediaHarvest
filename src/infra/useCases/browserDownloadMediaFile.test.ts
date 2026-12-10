import BrowserDownloadDispatched from '#domain/events/BrowserDownloadDispatched'
import BrowserDownloadIsFailed from '#domain/events/BrowserDownloadFailed'
import { DownloadTarget } from '#domain/valueObjects/downloadTarget'
import { TweetInfo } from '#domain/valueObjects/tweetInfo'
import { BrowserDownloadMediaFile } from './browserDownloadMediaFile'
import { faker } from '@faker-js/faker/locale/en'
import { downloads } from 'webextension-polyfill'

const generateDownloadTarget = () =>
  new DownloadTarget({
    filename: faker.system.fileName(),
    url: faker.internet.url(),
  })

afterEach(() => jest.resetAllMocks())

it('can download target file and emit browser download event', async () => {
  const mockDownload = jest.spyOn(downloads, 'download').mockResolvedValue(1)
  const tweetInfo = new TweetInfo({
    screenName: 'someone',
    tweetId: '1145141919810',
  })
  const useCase = new BrowserDownloadMediaFile(tweetInfo, false)

  const targets = faker.helpers.multiple(generateDownloadTarget, {
    count: faker.number.int({ min: 1, max: 20 }),
  })

  await Promise.all(targets.map(target => useCase.process({ target })))

  expect(mockDownload).toHaveBeenCalledTimes(targets.length)
  expect(useCase.events.length).toBe(targets.length)
  expect(
    useCase.events.every(event => event instanceof BrowserDownloadDispatched)
  ).toBeTruthy()
})

it.each([
  ['emoji formatting characters', '\u200D\uFE0F'],
  ['a truncated emoji', '\uD83D'],
  ['a replacement character', '\uFFFD'],
])('cleans %s when retrying a saved download', async (_, invalidText) => {
  const mockDownload = jest.spyOn(downloads, 'download').mockResolvedValue(1)
  const tweetInfo = new TweetInfo({
    screenName: 'someone',
    tweetId: '1145141919810',
  })
  const useCase = new BrowserDownloadMediaFile(tweetInfo, false)
  const target = new DownloadTarget({
    url: 'https://example.com/video.mp4',
    filename: `someone/𠮷祥${invalidText}预览-01.mp4`,
  })

  const transfer = await useCase.process({ target })

  expect(transfer).toEqual({ state: 'downloading', downloadId: 1 })
  expect(mockDownload).toHaveBeenCalledWith(
    expect.objectContaining({ filename: 'someone/𠮷祥预览-01.mp4' })
  )
  const dispatched = useCase.events.find(
    event => event instanceof BrowserDownloadDispatched
  )
  expect(dispatched?.downloadConfig.toJSON().filename).toBe(
    'someone/𠮷祥预览-01.mp4'
  )
})

it('can emit internal error event when the browser download api has error', async () => {
  const mockDownload = jest
    .spyOn(downloads, 'download')
    .mockResolvedValue(undefined as unknown as number)
  const tweetInfo = new TweetInfo({
    screenName: 'someone',
    tweetId: '1145141919810',
  })
  const useCase = new BrowserDownloadMediaFile(tweetInfo, false)

  const targets = faker.helpers.multiple(generateDownloadTarget, {
    count: faker.number.int({ min: 1, max: 20 }),
  })

  await Promise.all(targets.map(target => useCase.process({ target })))

  expect(mockDownload).toHaveBeenCalledTimes(targets.length)
  expect(useCase.events.length).toBe(targets.length)
  expect(
    useCase.events.every(event => event instanceof BrowserDownloadIsFailed)
  ).toBeTruthy()
})
