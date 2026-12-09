import MediaType from '#enums/mediaType'
import { downloadIDB } from '#libs/idb/download/db'
import type { DownloadHistoryItem } from '#libs/idb/download/schema'
import { MockSearchTweetIdsByHashTags } from '#mocks/useCases/searchTweetIdsByHashtags'
import { SearchDownloadHistoryUseCase } from '../../applicationUseCases/searchDownloadHistory'
import { SearchDownloadHistoryFromIDB } from './searchDownloadHistoryFromIDB'
import { faker } from '@faker-js/faker/locale/en'

describe('integrated test for searching download history from indexedDB.', () => {
  const useCase = new SearchDownloadHistoryFromIDB(downloadIDB)

  beforeAll(async () => {
    const items: DownloadHistoryItem[] = [
      {
        displayName: 'cool guy',
        screenName: 'cool_guy_really',
        downloadTime: faker.date.recent(),
        hashtags: new Set(['a', 'b', 'c']),
        mediaType: MediaType.Mixed,
        thumbnail: faker.image.url(),
        tweetId: '1',
        tweetTime: faker.date.recent(),
        userId: '1234567890123456789',
      },
    ]
    const context = await downloadIDB.prepareTransaction('history', 'readwrite')

    const collection = context.tx.objectStore('history')
    for (const item of items) {
      collection.put(item)
    }

    context.completeTx()
  })

  beforeEach(() => {
    jest.resetAllMocks()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    const client = await downloadIDB.connect()
    await client.clear('history')
  })

  it('can search download history', async () => {
    const result = await useCase.process({
      limit: 10,
      skip: 0,
      filters: [({ screenName }) => screenName.includes('guy')],
      orderBy: { key: 'downloadTime', type: 'desc' },
    })

    expect(result.error).toBeUndefined()
    expect(result.items.length).toBe(1)
    expect(result.matchedCount).toBe(1)
  })

  it('matches exact account IDs before pagination and combines filters', async () => {
    const database = await downloadIDB.connect()
    const item = (await database.get('history', '1'))!
    await database.put('history', {
      ...item,
      tweetId: '2',
      userId: '1234567890123456788',
      downloadTime: new Date(item.downloadTime.getTime() + 1),
    })

    const search = new SearchDownloadHistoryUseCase(
      useCase,
      new MockSearchTweetIdsByHashTags()
    )
    const filter = {
      userId: '1234567890123456789',
      userName: 'COOL',
      mediaType: MediaType.Mixed,
    }
    const query = { page: 1, itemPerPage: 1, filter, hashtags: [] }

    const match = await search.process(query)
    expect(match.result.items.map(item => item.id)).toEqual(['1'])
    expect(match.$metadata.matchedCount).toBe(1)
    expect(match.$metadata.page.next).toBeNull()

    const partial = await search.process({
      ...query,
      filter: { ...filter, userId: '123456789012345678' },
    })
    expect(partial.result.items).toEqual([])

    const wrongType = await search.process({
      ...query,
      filter: { ...filter, mediaType: MediaType.Video },
    })
    expect(wrongType.result.items).toEqual([])
  })
})
