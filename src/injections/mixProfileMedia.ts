/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { unifyProfileMediaTab } from './profileMediaTab'

type NativeTweet = {
  __typename: string
  rest_id?: string
  media_entities2?: { type?: string; media_url_https?: string }[]
  tweet?: NativeTweet
}

type GridItem = {
  __typename: string
  content: {
    __typename: string
    display_type?: string
    tweet_results?: { result?: NativeTweet }
  }
}

type ModuleItem = { entry_id: string; item: GridItem }

type Entry = {
  entry_id: string
  sort_index: string
  content: {
    __typename: string
    display_type?: string
    content?: GridItem['content']
    items?: ModuleItem[]
    cursor_type?: string
    value?: string
  }
}

type Instruction = {
  __typename: string
  direction?: string
  module_entry_id?: string
  module_items?: ModuleItem[]
  entries?: Entry[]
}

type ProfileTimeline = { timeline?: { instructions?: Instruction[] } }

type Payload = {
  data?: {
    user_result_by_screen_name?: {
      result?: {
        id?: string
        profile_user_photo_timeline?: ProfileTimeline
        profile_user_video_timeline?: ProfileTimeline
      }
    }
  }
}

type Query = { id?: string | null; name: string; operationKind: string }
type Variables = { cursor?: string | null; screenName?: string }

type NativeSource = {
  mergeMap(map: (payload: Payload) => Promise<Payload>): NativeSource
  toPromise(): Promise<Payload | undefined>
}

export type NativeRelayNetwork = {
  execute(
    query: Query,
    variables: Variables,
    ...options: unknown[]
  ): NativeSource
}

type PreloadedQuery = {
  operation: { request: { node: { params: Query }; variables: Variables } }
  source: NativeSource
}

type RelayEnvironment = {
  getNetwork(): NativeRelayNetwork
  executeWithSource?(input: PreloadedQuery): NativeSource
}

type Router = {
  options?: {
    context?: {
      relayEnvironment?: RelayEnvironment
      i18n?: { t(key: string): string }
    }
  }
  latestLocation?: { href: string }
  navigate?(options: {
    to: string
    search: Record<string, string>
    replace: boolean
  }): Promise<unknown>
  subscribe?(event: 'onResolved', callback: () => void): void
}

type GridPage = Pick<Window, 'location'> &
  Partial<Pick<Window, 'document' | 'performance' | 'fetch'>>

const routerProperty = '__TSR_ROUTER__'
const videoCursorPrefix = 'media-harvest-video-'
const photoQuery = 'UserPhotoTimeline'
const videoQuery = 'UserVideoTimeline'
// The current X web persisted operation. A native Videos request supplies its
// operation for the rest of the tab session if X rotates this ID.
const defaultVideoQuery = {
  name: videoQuery,
  id: 'Hbxl5IqI4c7Ire72AqKZYA',
  operationKind: 'query',
  metadata: {},
  text: null,
}

function preferPhotoGrid(router: Router, page: GridPage) {
  const updateMediaTab = page.document && unifyProfileMediaTab(page.document)
  let pendingRedirect: string | undefined
  router.subscribe?.('onResolved', () => {
    const url = new URL(page.location.href)
    const profile = /^\/(\w+)\/media\/?$/.exec(url.pathname)?.[1]
    updateMediaTab?.(
      profile,
      router.options?.context?.i18n?.t('Media') ?? 'Media'
    )
    if (!profile || url.searchParams.get('filter') === 'photo') {
      pendingRedirect = undefined
      return
    }
    if (url.href === pendingRedirect || !router.navigate) return
    const href = url.href
    pendingRedirect = href
    url.searchParams.set('filter', 'photo')
    void router
      .navigate({
        to: url.pathname,
        search: Object.fromEntries(url.searchParams),
        replace: true,
      })
      .catch(() => {
        if (pendingRedirect === href) pendingRedirect = undefined
      })
  })
}

async function findVideoQuery(page: GridPage): Promise<Query | undefined> {
  if (!page.fetch || !page.performance) return
  // The native photo route also loads X's video timeline module. In a new
  // deployment its persisted ID can differ from the one bundled here.
  const assets = page.performance
    .getEntriesByType('resource')
    .map(entry => entry.name)
    .filter(name =>
      /^https:\/\/abs\.twimg\.com\/x-web\/x-web\/assets\/[\w-]+\.js$/.test(name)
    )
    .slice(-32)
  const signal = AbortSignal.timeout(1500)
  return Promise.any(
    assets.map(async asset => {
      const response = await page.fetch!(asset, {
        cache: 'force-cache',
        credentials: 'omit',
        signal,
      })
      const match =
        /\bparams\s*:\s*\{\s*id\s*:\s*["'`]([\w-]+)["'`][^{}]{0,30}(?:\{\})?[^{}]{0,60}\bname\s*:\s*["'`]UserVideoTimeline["'`]/.exec(
          await response.text()
        )
      if (!match) throw new Error('Not the video timeline module')
      return { ...defaultVideoQuery, id: match[1] }
    })
  ).catch(() => undefined)
}

function postOf(content: GridItem['content'] | undefined) {
  const result = content?.tweet_results?.result
  return result?.__typename === 'TweetWithVisibilityResults'
    ? result.tweet
    : result
}

function bottomCursor(instructions: Instruction[]) {
  return instructions
    .filter(instruction => instruction.__typename === 'TimelineAddEntries')
    .flatMap(instruction => instruction.entries ?? [])
    .find(entry => entry.content.cursor_type === 'Bottom')?.content.value
}

function videoGridItems(instructions: Instruction[], moduleId: string) {
  return instructions
    .filter(instruction => instruction.__typename === 'TimelineAddEntries')
    .flatMap(instruction => instruction.entries ?? [])
    .flatMap(({ content: item }) => {
      const content = item.content
      const post = postOf(content)
      if (
        item.__typename !== 'TimelineTimelineItem' ||
        content?.__typename !== 'TimelineTweet' ||
        !post?.rest_id ||
        !post.media_entities2?.some(
          media =>
            (media.type === 'video' || media.type === 'animated_gif') &&
            media.media_url_https
        )
      )
        return []
      return [
        {
          entry_id: `${moduleId}-tweet-${post.rest_id}`,
          item: { ...item, content: { ...content, display_type: 'MediaGrid' } },
        },
      ]
    })
}

function mixedItems(photos: ModuleItem[], videos: ModuleItem[]) {
  if (!videos.length) return photos
  const byId = new Map(videos.map(item => [item.entry_id, item]))
  for (const item of photos) byId.set(item.entry_id, item)
  return [...byId.values()].sort((left, right) => {
    const a = postOf(left.item.content)?.rest_id ?? ''
    const b = postOf(right.item.content)?.rest_id ?? ''
    return b.length - a.length || b.localeCompare(a)
  })
}

function combineInstructions(photos: Instruction[], videos: Instruction[]) {
  return photos.map(instruction => {
    if (instruction.__typename === 'TimelineAddToModule') {
      const { module_entry_id: id, module_items: items } = instruction
      if (id && items && id.startsWith('profile-photo-grid-'))
        return {
          ...instruction,
          module_items: mixedItems(items, videoGridItems(videos, id)),
        }
    }
    if (instruction.__typename === 'TimelineAddEntries') {
      return {
        ...instruction,
        entries: instruction.entries?.map(entry => {
          const { entry_id: id, content } = entry
          if (
            content.__typename !== 'TimelineTimelineModule' ||
            !id.startsWith('profile-photo-grid-') ||
            !content.items
          )
            return entry
          return {
            ...entry,
            content: {
              ...content,
              items: mixedItems(content.items, videoGridItems(videos, id)),
            },
          }
        }),
      }
    }
    return instruction
  })
}

function gridModuleId(instructions: Instruction[]) {
  for (const instruction of instructions) {
    if (instruction.module_entry_id?.startsWith('profile-photo-grid-'))
      return instruction.module_entry_id
    const entry = instruction.entries?.find(
      ({ content, entry_id }) =>
        content.__typename === 'TimelineTimelineModule' &&
        entry_id.startsWith('profile-photo-grid-')
    )
    if (entry) return entry.entry_id
  }
}

function replaceInstructions(
  payload: Payload,
  instructions: Instruction[]
): Payload {
  const lookup = payload.data?.user_result_by_screen_name
  const user = lookup?.result
  const timeline = user?.profile_user_photo_timeline
  return {
    ...payload,
    data: {
      ...payload.data,
      user_result_by_screen_name: {
        ...lookup,
        result: {
          ...user,
          profile_user_photo_timeline: {
            ...timeline,
            timeline: { ...timeline?.timeline, instructions },
          },
        },
      },
    },
  }
}

const endOfTimeline = {
  __typename: 'TimelineTerminateTimeline',
  direction: 'Bottom',
}

function continueWithVideos(instructions: Instruction[], cursor: string) {
  return [
    ...instructions.flatMap(instruction => {
      if (instruction.__typename !== endOfTimeline.__typename)
        return [instruction]
      if (instruction.direction === 'TopAndBottom')
        return [{ ...instruction, direction: 'Top' }]
      return instruction.direction === 'Bottom' ? [] : [instruction]
    }),
    {
      __typename: 'TimelineAddEntries',
      entries: [
        {
          entry_id: 'cursor-bottom-media-harvest',
          sort_index: '0',
          content: {
            __typename: 'TimelineTimelineCursor',
            cursor_type: 'Bottom',
            value: cursor,
          },
        },
      ],
    },
  ]
}

async function withVideoDeadline(source: NativeSource) {
  let cancel: (() => void) | undefined
  try {
    return await Promise.race([
      source.toPromise(),
      new Promise<undefined>(resolve => {
        const timer = setTimeout(resolve, 3000)
        cancel = () => clearTimeout(timer)
      }),
    ])
  } finally {
    cancel?.()
  }
}

function installNetworkHook(
  environment: RelayEnvironment,
  router: Router,
  page: GridPage
) {
  const network = environment.getNetwork()
  const execute = network.execute.bind(network)
  let videosQuery: Query = defaultVideoQuery
  let discovery: Promise<Query | undefined> | undefined
  const mixed = new WeakSet<Payload>()
  let continuationNumber = 0
  let sourceFactory: { from(value: Promise<Payload>): NativeSource } | undefined
  let visit:
    | {
        account: string
        moduleId?: string
        continuation?: { cursor: string; emptyPage: Payload }
        cursors: Map<string | null, string | null | undefined>
        videoPage?: {
          cursor: string | null
          payload: Promise<Payload | undefined>
        }
      }
    | undefined

  const withMixedPhotos = (
    query: Query,
    variables: Variables,
    options: unknown[],
    original: () => NativeSource
  ) => {
    if (query.name === videoQuery && query.id) videosQuery = query
    const account = variables?.screenName?.toLowerCase()
    if (query.name !== photoQuery || !account) return original()
    const photoCursor = variables.cursor ?? null
    const localCursor =
      sourceFactory && photoCursor?.startsWith(videoCursorPrefix)
    const viewingPhotos = () =>
      [page.location.href, router.latestLocation?.href].some(href => {
        if (!href) return false
        const url = new URL(href, page.location.href)
        return (
          url.pathname.toLowerCase().replace(/\/$/, '') ===
            `/${account}/media` && url.searchParams.get('filter') === 'photo'
        )
      })
    if (!viewingPhotos() && !localCursor) return original()
    if (
      localCursor &&
      (!viewingPhotos() ||
        account !== visit?.account ||
        photoCursor !== visit.continuation?.cursor)
    ) {
      // A previously mounted timeline can still hold a client-only cursor.
      return sourceFactory!.from(
        Promise.resolve(
          account === visit?.account
            ? (visit.continuation?.emptyPage ?? {})
            : {}
        )
      )
    }
    if (account !== visit?.account) {
      visit = { account, cursors: new Map() }
    }
    const current = visit
    const videoOnly =
      current.continuation?.cursor === photoCursor
        ? current.continuation
        : undefined
    const source = videoOnly
      ? sourceFactory!.from(Promise.resolve(videoOnly.emptyPage))
      : original()
    if (!source.mergeMap) return source
    const factory = source.constructor as unknown as typeof sourceFactory
    if (typeof factory?.from === 'function') sourceFactory = factory
    return source.mergeMap(async payload => {
      const lookup = payload?.data?.user_result_by_screen_name
      const user = lookup?.result
      const photoTimeline = user?.profile_user_photo_timeline
      const photos = photoTimeline?.timeline
      if (
        !user?.id ||
        mixed.has(payload) ||
        !photos?.instructions ||
        !viewingPhotos() ||
        current !== visit
      )
        return payload

      // A directly loaded page may be hydrated by X before the browser asks
      // for photos. Start the video feed on the first photo page we observe.
      const pageCursors = current.cursors
      if (!pageCursors.size || photoCursor === null)
        pageCursors.set(photoCursor, null)
      const videoCursor = pageCursors.get(photoCursor)
      if (videoCursor === undefined) return payload
      const nextPhoto = bottomCursor(photos.instructions)
      try {
        if (current.videoPage?.cursor !== videoCursor) {
          const fetchVideoPage = (operation: Query) =>
            withVideoDeadline(
              execute(
                operation,
                { ...variables, cursor: videoCursor },
                options[0] ?? {}
              )
            )
          const loadVideos = async () => {
            const operation = videosQuery
            const result = await fetchVideoPage(operation).catch(
              () => undefined
            )
            if (
              result?.data?.user_result_by_screen_name?.result
                ?.profile_user_video_timeline
            )
              return result
            if (operation !== defaultVideoQuery) return result
            discovery ??= findVideoQuery(page)
            const latest = await discovery
            if (!latest?.id || latest.id === operation.id) return result
            if (!viewingPhotos() || current !== visit) return result
            videosQuery = latest
            return fetchVideoPage(latest)
          }
          current.videoPage = {
            cursor: videoCursor,
            payload: loadVideos(),
          }
        }
        const videoPayload = await current.videoPage.payload
        const videoUser = videoPayload?.data?.user_result_by_screen_name?.result
        const videoTimeline = videoUser?.profile_user_video_timeline?.timeline
        if (videoUser?.id !== user.id || !videoTimeline?.instructions)
          throw new Error(
            'The video response does not match the photos profile'
          )
        if (!viewingPhotos() || current !== visit) return payload
        const nextVideo = bottomCursor(videoTimeline.instructions)
        const moreVideos = nextVideo === videoCursor ? undefined : nextVideo
        let instructions = combineInstructions(
          photos.instructions,
          videoTimeline.instructions
        )
        const nativeModuleId = gridModuleId(photos.instructions)
        if (nativeModuleId) current.moduleId = nativeModuleId
        if (nextPhoto && nextPhoto !== photoCursor) {
          pageCursors.set(nextPhoto, moreVideos)
        } else if (!nextPhoto) {
          if (!nativeModuleId) {
            const id = current.moduleId ?? `profile-photo-grid-${user.id}`
            const items = videoGridItems(videoTimeline.instructions, id)
            if (items.length && current.moduleId) {
              instructions.push({
                __typename: 'TimelineAddToModule',
                module_entry_id: id,
                module_items: items,
              })
            } else if (items.length && photoCursor === null) {
              instructions.push({
                __typename: 'TimelineAddEntries',
                entries: [
                  {
                    entry_id: id,
                    sort_index: postOf(items[0].item.content)?.rest_id ?? '1',
                    content: {
                      __typename: 'TimelineTimelineModule',
                      display_type: 'VerticalGrid',
                      items,
                    },
                  },
                ],
              })
              current.moduleId = id
            }
          }
          // Relay treats this as another Photos page. Keep using the same
          // native grid module, and give only the real video cursor to X.
          if (moreVideos && current.moduleId && sourceFactory) {
            const cursor = `${videoCursorPrefix}${++continuationNumber}`
            const emptyPage = replaceInstructions(payload, [endOfTimeline])
            current.continuation = { cursor, emptyPage }
            pageCursors.set(cursor, moreVideos)
            instructions = continueWithVideos(instructions, cursor)
          }
        }
        const response = replaceInstructions(payload, instructions)
        mixed.add(response)
        return response
      } catch {
        current.videoPage = undefined
        if (nextPhoto && nextPhoto !== photoCursor)
          pageCursors.set(nextPhoto, videoCursor)
        return payload
      }
    })
  }
  network.execute = (query, variables, ...options) =>
    withMixedPhotos(query, variables, options, () =>
      execute(query, variables, ...options)
    )

  // X can deliver the first page through Relay's preloaded query source,
  // without calling network.execute for the Photos operation in this tab.
  const executeWithSource = environment.executeWithSource?.bind(environment)
  if (executeWithSource) {
    environment.executeWithSource = input => {
      const { operation, source } = input
      const query = operation?.request?.node?.params
      if (query?.name !== photoQuery) return executeWithSource(input)
      return executeWithSource({
        ...input,
        source: withMixedPhotos(
          query,
          operation.request.variables,
          [],
          () => source
        ),
      })
    }
  }
}

export function mixProfileMedia(page: GridPage) {
  // X publishes its router while constructing it and then deletes the property.
  // Intercept that assignment so companion queries use X's own Relay network.
  if (Object.getOwnPropertyDescriptor(page, routerProperty)) return
  Reflect.defineProperty(page, routerProperty, {
    configurable: true,
    set(router: Router) {
      Object.defineProperty(page, routerProperty, {
        value: router,
        configurable: true,
        enumerable: true,
        writable: true,
      })
      try {
        preferPhotoGrid(router, page)
        const environment = router?.options?.context?.relayEnvironment
        if (!environment) return
        installNetworkHook(environment, router, page)
      } catch {
        // Leave the native timeline running if X changes its network client.
      }
    },
  })
}
