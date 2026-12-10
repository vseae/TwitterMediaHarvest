import { type NativeRelayNetwork, mixProfileMedia } from './mixProfileMedia'
import { readFileSync } from 'node:fs'

type NativePayload = NonNullable<
  Awaited<ReturnType<ReturnType<NativeRelayNetwork['execute']>['toPromise']>>
>

function loadTimeline(name: 'Photo' | 'Video') {
  return JSON.parse(
    readFileSync(
      `src/libs/XApi/parsers/v2/test-data/User${name}Timeline.json`,
      'utf8'
    )
  )
}

class Source<T> {
  constructor(private readonly promise: Promise<T>) {}

  static from<U>(promise: Promise<U>) {
    return new Source(promise)
  }

  mergeMap<U>(map: (value: T) => Promise<U>) {
    return new Source(this.promise.then(map))
  }

  toPromise() {
    return this.promise
  }
}

const photoQuery = {
  id: 'photo',
  name: 'UserPhotoTimeline',
  operationKind: 'query',
}
const photoUrl = 'https://x.com/alice/media?filter=photo'

function setup(
  url = photoUrl,
  assets?: {
    performance: Pick<Performance, 'getEntriesByType'>
    fetch: typeof fetch
  }
) {
  const photo = loadTimeline('Photo')
  const video = loadTimeline('Video')
  const photos = photo.data.user_result_by_screen_name.result
  const videos = video.data.user_result_by_screen_name.result
  videos.id = photos.id
  const photoInstructions =
    photos.profile_user_photo_timeline.timeline.instructions
  const videoInstructions =
    videos.profile_user_video_timeline.timeline.instructions
  const native = jest.fn<
    ReturnType<NativeRelayNetwork['execute']>,
    Parameters<NativeRelayNetwork['execute']>
  >((query, _variables, cacheConfig) => {
    if (query.name === 'UserVideoTimeline' && cacheConfig === undefined)
      throw new TypeError('Relay requires a cache config for a query')
    return new Source(
      Promise.resolve(query.name === 'UserPhotoTimeline' ? photo : video)
    )
  })
  const network: NativeRelayNetwork = { execute: native }
  const navigate = jest.fn(() => Promise.resolve())
  const environment = {
    getNetwork: () => network,
    executeWithSource: ({
      source,
    }: {
      source: Source<NativePayload>
      operation: unknown
    }) => source,
  }
  let resolved:
    | ((event: { fromLocation?: { pathname: string } }) => void)
    | undefined
  const page = { location: { href: url }, ...assets } as Pick<
    Window,
    'location'
  > & {
    __TSR_ROUTER__?: unknown
  }
  mixProfileMedia(page)
  const router = {
    latestLocation: { href: url },
    options: { context: { relayEnvironment: environment } },
    navigate,
    subscribe: (_event: string, listener: typeof resolved) => {
      resolved = listener
    },
  }
  page.__TSR_ROUTER__ = router

  return {
    photo,
    video,
    photoInstructions,
    videoInstructions,
    native,
    network,
    navigate,
    environment,
    router,
    resolveRoute: (fromLocation?: { pathname: string }) =>
      resolved?.({ fromLocation }),
  }
}

it.each(['', '&filter=video', '&filter=live'])(
  'opens the mixed grid from the native Media URL (%s)',
  filter => {
    const { navigate, resolveRoute } = setup(
      'https://x.com/alice/media?s=20' + filter
    )
    resolveRoute({ pathname: '/alice' })
    expect(navigate).toHaveBeenCalledWith({
      to: '/alice/media',
      search: { s: '20', filter: 'photo' },
      replace: true,
    })
    navigate.mockClear()
    resolveRoute({ pathname: '/alice/media' })
    expect(navigate).not.toHaveBeenCalled()
  }
)

it('mixes photos supplied by the native preloaded source before Relay renders them', async () => {
  const { environment, photo, native } = setup()
  const source = Source.from<NativePayload>(Promise.resolve(photo))
  const response = await environment
    .executeWithSource({
      source,
      operation: {
        request: {
          node: { params: photoQuery },
          variables: { screenName: 'Alice' },
        },
      },
    })
    .toPromise()
  expect(
    response.data?.user_result_by_screen_name?.result
      ?.profile_user_photo_timeline?.timeline?.instructions?.[0]?.module_items
  ).toHaveLength(38)
  expect(native).toHaveBeenCalledTimes(1)
})

it('merges a Photos request started before X commits the new page URL', async () => {
  const { network, native, router } = setup('https://x.com/alice')
  router.latestLocation.href = '/alice/media?filter=photo'
  const response = await network
    .execute(photoQuery, { screenName: 'Alice' })
    .toPromise()
  const entries =
    response?.data?.user_result_by_screen_name?.result
      ?.profile_user_photo_timeline?.timeline?.instructions?.[0]?.module_items
  expect(entries).toHaveLength(38)
  expect(native).toHaveBeenCalledTimes(2)
})

it('reads the video query ID from the loaded X module if the bundled ID fails', async () => {
  const asset = 'https://abs.twimg.com/x-web/x-web/assets/new-video.js'
  const fetch = jest
    .fn<
      ReturnType<typeof globalThis.fetch>,
      Parameters<typeof globalThis.fetch>
    >()
    .mockResolvedValue(
      new Response(
        'params:{id:`updated-query`,metadata:{},name:`UserVideoTimeline`,operationKind:`query`}'
      )
    )
  const { native, network, photo, video } = setup(photoUrl, {
    fetch,
    performance: {
      getEntriesByType: () => [{ name: asset } as PerformanceEntry],
    },
  })
  native
    .mockImplementationOnce(() =>
      Source.from<NativePayload>(Promise.resolve(photo))
    )
    .mockImplementationOnce(() =>
      Source.from<NativePayload>(Promise.resolve({}))
    )
    .mockImplementationOnce(() =>
      Source.from<NativePayload>(Promise.resolve(video))
    )
  const response = await network
    .execute(photoQuery, { screenName: 'Alice' })
    .toPromise()
  expect(fetch).toHaveBeenCalledWith(
    asset,
    expect.objectContaining({ credentials: 'omit' })
  )
  expect(native).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'updated-query' }),
    {
      screenName: 'Alice',
      cursor: null,
    },
    {}
  )
  expect(
    response?.data?.user_result_by_screen_name?.result
      ?.profile_user_photo_timeline?.timeline?.instructions?.[0]?.module_items
  ).toHaveLength(38)
})
it('passes video posts to the same native grid and keeps their visibility data', async () => {
  const { photoInstructions, videoInstructions, native, network } = setup()
  const originalPhoto = photoInstructions[0].module_items[0]
  const video = videoInstructions[1].entries[0].content
  const original = video.content.tweet_results.result
  const wrapper = { __typename: 'TweetWithVisibilityResults', tweet: original }
  video.content.tweet_results.result = wrapper
  // A photo tile and a video result from the same mixed-media post.
  videoInstructions[1].entries[1].content.content.tweet_results.result.rest_id =
    originalPhoto.item.content.tweet_results.result.rest_id

  const response = await network
    .execute(photoQuery, { screenName: 'Alice' })
    .toPromise()
  const grid =
    response?.data?.user_result_by_screen_name?.result
      ?.profile_user_photo_timeline?.timeline?.instructions?.[0]
  const items = grid?.module_items ?? []
  expect(grid?.module_entry_id).toBe(photoInstructions[0].module_entry_id)
  expect(items).toContain(originalPhoto)
  const tile = items.find(
    item => item.item.content.tweet_results?.result === wrapper
  )
  expect(tile?.item.content.display_type).toBe('MediaGrid')
  expect(tile?.entry_id).toBe(
    `${grid?.module_entry_id}-tweet-${original.rest_id}`
  )
  expect(video.content.display_type).toBe('Tweet')
  expect(items).toHaveLength(37)
  expect(photoInstructions[0].module_items).toHaveLength(19)
  expect(native).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'UserVideoTimeline' }),
    { screenName: 'Alice', cursor: null },
    {}
  )
})

function fixtureBottomCursor(
  instructions: {
    entries?: { content: { cursor_type?: string; value?: string } }[]
  }[]
) {
  return instructions
    .flatMap(instruction => instruction.entries ?? [])
    .find(entry => entry.content.cursor_type === 'Bottom')?.content.value
}

it('keeps the native photo cursor and uses the separate video cursor on scroll', async () => {
  const { photoInstructions, videoInstructions, native, network } = setup()
  const photos = fixtureBottomCursor(photoInstructions)
  const videos = fixtureBottomCursor(videoInstructions)
  expect(photos).toBeDefined()
  expect(videos).toBeDefined()
  expect(photos).not.toBe(videos)

  const response = await network
    .execute(photoQuery, { screenName: 'Alice' })
    .toPromise()
  const instructions =
    response?.data?.user_result_by_screen_name?.result
      ?.profile_user_photo_timeline?.timeline?.instructions ?? []
  expect(fixtureBottomCursor(instructions)).toBe(photos)
  await network
    .execute(photoQuery, { screenName: 'Alice', cursor: photos })
    .toPromise()

  expect(
    native.mock.calls.map(([query, variables]) => [
      query.name,
      variables.cursor,
    ])
  ).toEqual([
    ['UserPhotoTimeline', undefined],
    ['UserVideoTimeline', null],
    ['UserPhotoTimeline', photos],
    ['UserVideoTimeline', videos],
  ])
})

it('uses the video operation supplied by X when its persisted query changes', async () => {
  const { native, network } = setup()
  const videoQuery = { ...photoQuery, name: 'UserVideoTimeline', id: 'updated' }
  await network.execute(videoQuery, { screenName: 'Alice' }, {}).toPromise()
  await network.execute(photoQuery, { screenName: 'Alice' }).toPromise()
  expect(native).toHaveBeenLastCalledWith(
    videoQuery,
    { screenName: 'Alice', cursor: null },
    {}
  )
})

it('passes the photos through if the video request fails', async () => {
  const { photo, native, network } = setup()
  native
    .mockImplementationOnce(
      () => new Source<NativePayload>(Promise.resolve(photo))
    )
    .mockImplementationOnce(
      () =>
        new Source<NativePayload>(
          Promise.reject(new Error('Video request failed'))
        )
    )
  await expect(
    network.execute(photoQuery, { screenName: 'Alice' }).toPromise()
  ).resolves.toBe(photo)
})

it('uses the native grid on a video-only profile and keeps loading after the photos end', async () => {
  const { photoInstructions, videoInstructions, native, network } = setup()
  photoInstructions.splice(0, photoInstructions.length, {
    __typename: 'TimelineTerminateTimeline',
    direction: 'Bottom',
  })
  const first = await network
    .execute(photoQuery, { screenName: 'Alice' })
    .toPromise()
  const instructions =
    first?.data?.user_result_by_screen_name?.result?.profile_user_photo_timeline
      ?.timeline?.instructions ?? []
  const grid = instructions
    .flatMap(row => row.entries ?? [])
    .find(entry => entry.content.__typename === 'TimelineTimelineModule')
  expect(grid?.content.items).toHaveLength(19)
  const cursor = fixtureBottomCursor(instructions)
  expect(cursor).toBeDefined()
  await network.execute(photoQuery, { screenName: 'Alice', cursor }).toPromise()
  expect(
    native.mock.calls.map(([query, variables]) => [
      query.name,
      variables.cursor,
    ])
  ).toEqual([
    ['UserPhotoTimeline', undefined],
    ['UserVideoTimeline', null],
    ['UserVideoTimeline', fixtureBottomCursor(videoInstructions)],
  ])
})

it.each([
  'https://x.com/alice/media',
  'https://x.com/bob/media?filter=photo',
  'https://x.com/alice',
])('leaves the photo response alone on %s', async url => {
  const { photo, native, network } = setup(url)
  await expect(
    network.execute(photoQuery, { screenName: 'Alice' }).toPromise()
  ).resolves.toBe(photo)
  expect(native).toHaveBeenCalledTimes(1)
})
