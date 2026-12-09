import type {
  DownloadTaskGroup,
  DownloadTaskTarget,
} from '#domain/valueObjects/downloadTask'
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
    new ManageDownloadTasks(store, transfer, async () => session, 1)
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

  const id = await manager.enqueue(
    [file('good.jpg'), file('bad.jpg'), file('later.jpg')],
    []
  )
  await manager.advance()
  await manager.control(id, 'pause')
  await manager.advance()
  expect(start).toHaveBeenCalledTimes(1)
  expect((await manager.list())[0].files.map(file => file.state)).toEqual([
    'paused',
    'queued',
    'queued',
  ])

  await manager.control(id, 'resume')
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
