/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { DownloadTarget } from '#domain/valueObjects/downloadTarget'
import type {
  DownloadTaskTarget,
  DownloadTransfer,
} from '#domain/valueObjects/downloadTask'
import { TweetInfo } from '#domain/valueObjects/tweetInfo'
import { getEventPublisher } from '#infra/eventPublisher'
import { Aria2DownloadMediaFile } from '#infra/useCases/aria2DownloadMediaFile'
import { BrowserDownloadMediaFile } from '#infra/useCases/browserDownloadMediaFile'
import { downloadIDB } from '#libs/idb/download/db'
import { downloadHistoryRepo } from '#provider'
import { ManageDownloadTasks } from '../applicationUseCases/manageDownloadTasks'
import { alarms, downloads, storage } from 'webextension-polyfill'

const sessionKey = 'download-task-session'
let session: Promise<string> | undefined

const getDownloadSession = () =>
  (session ??= (async () => {
    if (!storage.session) return crypto.randomUUID()
    const stored = (await storage.session.get(sessionKey))[sessionKey]
    if (typeof stored === 'string') return stored
    const token = crypto.randomUUID()
    await storage.session.set({ [sessionKey]: token })
    return token
  })().catch(error => {
    session = undefined
    throw error
  }))

const inspect = async (id: number): Promise<DownloadTransfer> => {
  const [item] = await downloads.search({ id })
  if (!item)
    return {
      state: 'failed',
      error: 'The download is missing from the browser.',
      canResume: false,
    }
  const state =
    item.state === 'complete'
      ? 'complete'
      : item.state === 'interrupted'
        ? 'failed'
        : item.paused
          ? 'paused'
          : 'downloading'
  return {
    state,
    completedAt:
      state === 'complete' && item.endTime
        ? Date.parse(item.endTime)
        : undefined,
    canResume: item.canResume,
    bytesReceived: item.bytesReceived,
    totalBytes: item.totalBytes,
    error: item.error,
  }
}

const start = async ({
  post,
  url,
  filename,
  saveAs,
  backend,
}: DownloadTaskTarget) => {
  const tweetInfo = new TweetInfo(post)
  const downloader =
    backend === 'aria2'
      ? new Aria2DownloadMediaFile(tweetInfo)
      : new BrowserDownloadMediaFile(tweetInfo, saveAs)
  const transfer = await downloader.process({
    target: new DownloadTarget({ url, filename }),
  })
  // Once a browser download has an ID, reporting failures must not trigger a second transfer.
  await getEventPublisher()
    .publishAll(...downloader.events)
    .catch(reportError)
  return transfer
}

let database: ReturnType<typeof downloadIDB.connect> | undefined
const getDatabase = () =>
  (database ??= downloadIDB.connect().catch(error => {
    database = undefined
    throw error
  }))

export const downloadTasks = new ManageDownloadTasks(
  {
    list: async () => (await getDatabase()).getAll('tasks'),
    get: async id => (await getDatabase()).get('tasks', id),
    save: async group => {
      await (await getDatabase()).put('tasks', group)
    },
  },
  {
    start,
    inspect,
    pause: id => downloads.pause(id),
    resume: id => downloads.resume(id),
  },
  getDownloadSession,
  undefined,
  downloadHistoryRepo
)

export const downloadQueueAlarm = 'advance-download-queue'

async function advanceDownloadQueue() {
  if (!(await alarms.get(downloadQueueAlarm))) {
    // Wake a suspended background worker while the queue has files to submit.
    await alarms.create(downloadQueueAlarm, { periodInMinutes: 1 })
  }
  if (!(await downloadTasks.advance())) await alarms.clear(downloadQueueAlarm)
}

let advance = Promise.resolve()
export function wakeDownloadQueue() {
  advance = advance.then(advanceDownloadQueue).catch(reportError)
}

function reportError(error: unknown) {
  // eslint-disable-next-line no-console
  console.error(error)
}
