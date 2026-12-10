import type {
  DownloadTaskGroup,
  DownloadTaskTarget,
} from '#domain/valueObjects/downloadTask'
import MediaType from '#enums/mediaType'
import { ManageDownloadTasks } from './manageDownloadTasks'

const post = { screenName: 'alice', tweetId: '10' }
const file = (filename: string): DownloadTaskTarget => ({
  post,
  filename,
  url: `https://pbs.twimg.com/media/${filename}`,
  saveAs: false,
})

test('a persisted batch keeps running after the worker wakes and waits for Resume after a browser restart', async () => {
  const groups = new Map<string, DownloadTaskGroup>()
  const store = {
    list: async () => [...groups.values()].map(group => structuredClone(group)),
    get: async (id: string) => structuredClone(groups.get(id)),
    save: async (group: DownloadTaskGroup) => {
      groups.set(group.id, structuredClone(group))
    },
  }
  let session = 'first'
  let complete = false
  const transfer = {
    start: jest.fn(async () => ({
      state: 'downloading' as const,
      downloadId: 1,
    })),
    inspect: async () => ({
      state: complete ? ('complete' as const) : ('downloading' as const),
    }),
    pause: jest.fn(),
    resume: jest.fn(),
  }

  const manager = () =>
    new ManageDownloadTasks(store, transfer, async () => session)
  const id = await manager().enqueue([file('one.jpg'), file('two.jpg')], [])
  await manager().advance()
  expect(transfer.start).toHaveBeenCalledTimes(1)
  expect((await manager().list())[0].files.map(file => file.state)).toEqual([
    'downloading',
    'queued',
  ])

  session = 'second'
  complete = true
  await manager().advance()
  expect(transfer.start).toHaveBeenCalledTimes(1)
  expect((await manager().list())[0]).toMatchObject({
    paused: true,
    files: [{ state: 'complete' }, { state: 'queued' }],
  })

  await manager().control(id, 'resume')
  await manager().advance()
  expect(transfer.start).toHaveBeenCalledTimes(2)
})

test('pausing stops queued files and retry leaves completed files alone', async () => {
  const groups = new Map<string, DownloadTaskGroup>()
  const store = {
    list: async () => [...groups.values()].map(group => structuredClone(group)),
    get: async (id: string) => structuredClone(groups.get(id)),
    save: async (group: DownloadTaskGroup) => {
      groups.set(group.id, structuredClone(group))
    },
  }
  const active = new Map<
    number,
    {
      state: 'downloading' | 'paused' | 'complete' | 'failed'
      canResume?: boolean
    }
  >()
  let nextId = 0
  const start = jest.fn(async (target: DownloadTaskTarget) => {
    const downloadId = ++nextId
    active.set(downloadId, { state: 'downloading' })
    if (target.filename === 'bad.jpg' && downloadId === 2) {
      active.set(downloadId, { state: 'failed', canResume: false })
    }
    return { state: 'downloading' as const, downloadId }
  })
  const manager = new ManageDownloadTasks(
    store,
    {
      start,
      inspect: async id => active.get(id)!,
      pause: async id => {
        active.set(id, { state: 'paused', canResume: true })
      },
      resume: async id => {
        active.set(id, { state: 'downloading' })
      },
    },
    async () => 'session',
    1
  )

  const id = await manager.enqueue([], [], { total: 3 })
  await manager.appendPreparedPost(id, [file('good.jpg')])
  await manager.advance()
  expect(await manager.preparationProgress(id)).toEqual({
    processed: 1,
    total: 3,
    interrupted: false,
  })
  await manager.control(id, 'pause')
  await manager.appendPreparedPost(id, [file('bad.jpg')])
  await manager.appendPreparedPost(id, [file('later.jpg')])
  manager.finishPreparation(id)
  await manager.advance()
  expect(start).toHaveBeenCalledTimes(1)
  expect((await manager.list())[0].files.map(file => file.state)).toEqual([
    'paused',
    'queued',
    'queued',
  ])

  await manager.control(id, 'resume')
  await manager.advance()
  expect((await manager.list())[0].files[0].state).toBe('downloading')
  active.set(1, { state: 'complete' })
  await manager.advance()
  expect((await manager.list())[0].files.map(file => file.state)).toEqual([
    'complete',
    'failed',
    'queued',
  ])

  await manager.control(id, 'pause')
  await manager.control(id, 'retry')
  await manager.advance()
  expect(start.mock.calls.map(([target]) => target.filename)).toEqual([
    'good.jpg',
    'bad.jpg',
    'bad.jpg',
  ])
  expect((await manager.list())[0].files[0].state).toBe('complete')
  expect((await manager.list())[0].files[2].state).toBe('queued')
  expect(await manager.retryInterruptedDownload(2)).toBe(true)
  await manager.advance()
  expect(start).toHaveBeenCalledTimes(3)
})

test('a paused download resumes only after another batch releases the file slot', async () => {
  const groups = new Map<string, DownloadTaskGroup>()
  const transfers = new Map<
    number,
    { state: 'downloading' | 'paused' | 'complete'; canResume?: boolean }
  >()
  const manager = new ManageDownloadTasks(
    {
      list: async () => structuredClone([...groups.values()]),
      get: async id => structuredClone(groups.get(id)),
      save: async group => {
        groups.set(group.id, structuredClone(group))
      },
    },
    {
      start: async () => {
        const downloadId = transfers.size + 1
        const state = 'downloading' as const
        transfers.set(downloadId, { state })
        return { downloadId, state }
      },
      inspect: async id => transfers.get(id)!,
      pause: async id => {
        transfers.set(id, { state: 'paused', canResume: true })
      },
      resume: async id => {
        transfers.set(id, { state: 'downloading' })
      },
    },
    async () => 'session'
  )

  const first = await manager.enqueue([file('first.jpg')], [])
  await manager.advance()
  await manager.control(first, 'pause')
  await manager.enqueue([file('second.jpg')], [])
  await manager.advance()

  await manager.control(first, 'resume')
  await manager.advance()
  expect(transfers.get(1)?.state).toBe('paused')
  transfers.set(2, { state: 'complete' })
  await manager.advance()
  expect(transfers.get(1)?.state).toBe('downloading')
})

test('saves a post once when its failed file is retried and all its media is complete', async () => {
  const groups = new Map<string, DownloadTaskGroup>()
  const store = {
    list: async () => [...groups.values()].map(group => structuredClone(group)),
    get: async (id: string) => structuredClone(groups.get(id)),
    save: async (group: DownloadTaskGroup) => {
      groups.set(group.id, structuredClone(group))
    },
  }
  const save = jest.fn().mockResolvedValue(undefined)
  let retryComplete = false
  const manager = new ManageDownloadTasks(
    store,
    {
      start: async () => ({ state: 'downloading', downloadId: 3 }),
      inspect: async id => ({
        state:
          id === 1 || (id === 3 && retryComplete)
            ? 'complete'
            : id === 2
              ? 'failed'
              : 'downloading',
      }),
      pause: jest.fn(),
      resume: jest.fn(),
    },
    async () => 'session',
    1,
    { save }
  )
  const id = await manager.recordSingle([
    {
      ...file('image.jpg'),
      historyOnCompletion: {
        tweetId: post.tweetId,
        tweetUser: {
          userId: 'user',
          screenName: 'alice',
          displayName: 'Alice',
        },
        mediaType: MediaType.Mixed,
        hashtags: [],
        tweetTime: new Date('2025-01-01'),
      },
      state: 'downloading',
      downloadId: 1,
    },
    { ...file('video.mp4'), state: 'downloading', downloadId: 2 },
  ])

  await manager.advance()
  expect(save).not.toHaveBeenCalled()

  await manager.control(id, 'retry')
  await manager.advance()
  expect(save).not.toHaveBeenCalled()

  retryComplete = true
  await manager.advance()
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.calls[0][0].id.value).toBe(post.tweetId)
  await manager.advance()
  expect(save).toHaveBeenCalledTimes(1)
})

test.each([
  { attempt: 'a newly completed retry', alreadyRecorded: false },
  {
    attempt: 'a retry completed before reopening the list',
    alreadyRecorded: true,
  },
])(
  'clears earlier duplicate failures after $attempt',
  async ({ alreadyRecorded }) => {
    const groups = new Map<string, DownloadTaskGroup>()
    const video = { ...file('video.mp4'), filename: '视频.mp4' }
    const failed = { ...video, filename: '视频\u200D\uFE0F.mp4' }
    const manager = new ManageDownloadTasks(
      {
        list: async () => structuredClone([...groups.values()]),
        get: async id => structuredClone(groups.get(id)),
        save: async group => {
          groups.set(group.id, structuredClone(group))
        },
      },
      {
        start: async () => ({ state: 'downloading', downloadId: 1 }),
        inspect: async () => ({ state: 'complete', completedAt: 30 }),
        pause: jest.fn(),
        resume: jest.fn(),
      },
      async () => 'session'
    )
    const now = jest.spyOn(Date, 'now').mockReturnValue(10)
    try {
      const successful = await manager.recordSingle([
        alreadyRecorded
          ? { ...video, state: 'complete', downloadId: 1 }
          : { ...video, state: 'failed' },
      ])
      now.mockReturnValue(20)
      const duplicate = await manager.recordSingle([
        { ...failed, state: 'failed', error: 'Invalid filename' },
      ])
      const other = await manager.recordSingle([
        { ...file('other.jpg'), state: 'failed' },
      ])
      if (!alreadyRecorded) {
        expect((await manager.list()).map(group => group.id)).toContain(
          duplicate
        )
        await manager.control(successful, 'retry')
        await manager.advance()
      }
      now.mockReturnValue(40)
      const later = await manager.recordSingle([{ ...video, state: 'failed' }])

      const visible = await manager.list()
      expect(visible.map(group => group.id)).toEqual([later, other, successful])
      expect(
        visible.find(group => group.id === successful)?.files[0].state
      ).toBe('complete')
    } finally {
      now.mockRestore()
    }
  }
)
