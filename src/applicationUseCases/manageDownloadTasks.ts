/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { DownloadHistory } from '#domain/entities/downloadHistory'
import type { IDownloadHistoryRepository } from '#domain/repositories/downloadHistory'
import type {
  DownloadPost,
  DownloadPreparationFailure,
  DownloadPreparationProgress,
  DownloadTask,
  DownloadTaskControl,
  DownloadTaskGroup,
  DownloadTaskGroupView,
  DownloadTaskTarget,
  DownloadTransfer,
} from '#domain/valueObjects/downloadTask'
import { sanitizeFilenameUnicode } from '#helpers/filename'

type TaskStore = {
  list(): Promise<DownloadTaskGroup[]>
  get(id: string): Promise<DownloadTaskGroup | undefined>
  save(group: DownloadTaskGroup): Promise<void>
}

type BrowserTransfer = {
  start(target: DownloadTaskTarget): Promise<DownloadTransfer>
  inspect(id: number): Promise<DownloadTransfer>
  pause(id: number): Promise<void>
  resume(id: number): Promise<void>
}

type BatchPreparation = { id?: string; total: number; posts?: DownloadPost[] }

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const downloadKey = (file: DownloadTask) =>
  JSON.stringify([
    file.post.tweetId,
    file.url,
    sanitizeFilenameUnicode(file.filename),
  ])

export class ManageDownloadTasks {
  private pending: Promise<unknown> = Promise.resolve()
  private readonly preparing = new Set<string>()

  constructor(
    private readonly store: TaskStore,
    private readonly transfer: BrowserTransfer,
    private readonly getSession: () => Promise<string>,
    private readonly parallelDownloads = 1,
    private readonly history?: Pick<IDownloadHistoryRepository, 'save'>
  ) {}

  enqueue(
    targets: DownloadTaskTarget[],
    preparationFailures: DownloadPreparationFailure[],
    preparation?: BatchPreparation
  ): Promise<string> {
    return this.serialize(async () =>
      this.saveGroup(
        'batch',
        targets.map(target => ({ ...target, state: 'queued' })),
        preparationFailures,
        preparation
      )
    )
  }

  appendPreparedPost(
    id: string,
    result: DownloadTaskTarget[] | DownloadPreparationFailure
  ) {
    return this.serialize(async () => {
      const group = await this.store.get(id)
      if (!group?.preparation)
        throw new Error('Download batch preparation is missing.')
      const { pendingPosts } = group.preparation
      if (pendingPosts) {
        const post = Array.isArray(result) ? result[0]?.post : result.post
        const index = pendingPosts.findIndex(
          item => item.tweetId === post?.tweetId
        )
        if (index === -1) return
        pendingPosts.splice(index, 1)
      }
      if (Array.isArray(result)) {
        group.files.push(
          ...result.map(target => ({
            ...target,
            id: crypto.randomUUID(),
            state: 'queued' as const,
          }))
        )
      } else {
        group.preparationFailures.push(result)
      }
      group.preparation.processed++
      await this.store.save(group)
    })
  }

  async preparationProgress(
    id: string
  ): Promise<DownloadPreparationProgress | undefined> {
    return this.progressOf(id, (await this.store.get(id))?.preparation)
  }

  beginLookup(id: string): Promise<DownloadPost[]> {
    return this.serialize(async () => {
      const preparation = (await this.store.get(id))?.preparation
      if (!preparation?.pendingPosts?.length || this.preparing.has(id))
        return []
      this.preparing.add(id)
      return preparation.pendingPosts
    })
  }

  finishPreparation(id: string) {
    this.preparing.delete(id)
  }

  recordSingle(
    files: (DownloadTaskTarget & DownloadTransfer)[]
  ): Promise<string> {
    return this.serialize(() => this.saveGroup('single', files, []))
  }

  list(): Promise<DownloadTaskGroupView[]> {
    return this.serialize(async () => {
      const session = await this.getSession()
      const groups = await this.withoutResolvedFailures(await this.readGroups())
      return groups.reverse().map(({ runSession, preparation, ...group }) => ({
        ...group,
        preparation: this.progressOf(group.id, preparation),
        paused:
          runSession !== session &&
          (this.preparing.has(group.id) ||
            group.files.some(
              file => file.state === 'queued' && file.retrySession !== session
            )),
      }))
    })
  }

  private async withoutResolvedFailures(groups: DownloadTaskGroup[]) {
    const failedGroups = groups.filter(
      group =>
        group.kind === 'single' &&
        group.files.length > 0 &&
        group.files.every(file => file.state === 'failed' && !file.saveAs)
    )
    if (!failedGroups.length) return groups

    const failedKeys = new Set(
      failedGroups.flatMap(group => group.files.map(downloadKey))
    )
    const completedAt = new Map<string, number>()
    for (const group of groups) {
      if (group.kind !== 'single') continue
      let changed = false
      for (const file of group.files) {
        if (file.state !== 'complete' || file.saveAs) continue
        const key = downloadKey(file)
        if (!failedKeys.has(key)) continue
        // Older tasks did not store the browser's completion time.
        if (file.completedAt === undefined && file.downloadId !== undefined) {
          const transfer = await this.transfer.inspect(file.downloadId)
          if (transfer.completedAt !== undefined) {
            file.completedAt = transfer.completedAt
            changed = true
          }
        }
        completedAt.set(
          key,
          Math.max(
            completedAt.get(key) ?? 0,
            file.completedAt ?? group.createdAt
          )
        )
      }
      if (changed) await this.store.save(group)
    }

    const resolved = new Set(
      failedGroups.filter(group =>
        group.files.every(
          file => (completedAt.get(downloadKey(file)) ?? -1) >= group.createdAt
        )
      )
    )
    return groups.filter(group => !resolved.has(group))
  }

  control(id: string, action: DownloadTaskControl): Promise<void> {
    return this.serialize(async () => {
      const group = (await this.readGroups()).find(group => group.id === id)
      if (!group) throw new Error('Download task group is missing.')

      const session = await this.getSession()
      if (action === 'pause') group.runSession = undefined
      if (action === 'resume') group.runSession = session
      const errors: string[] = []
      for (const file of group.files) {
        if (action === 'pause') {
          file.retrySession = undefined
          file.resumeSession = undefined
        }
        if (action === 'retry' && file.state === 'failed') {
          this.queueRetry(file, session)
        } else if (file.downloadId !== undefined) {
          if (action === 'resume') {
            if (
              file.canResume &&
              (file.state === 'paused' || file.state === 'failed')
            )
              file.resumeSession = session
            continue
          }
          const error = await this.controlTransfer(
            file,
            file.downloadId,
            action
          )
          if (error) errors.push(error)
        }
      }
      await this.store.save(group)
      if (errors.length) throw new Error(errors[0])
    })
  }

  retryInterruptedDownload(downloadId: number): Promise<boolean> {
    return this.serialize(async () => {
      for (const group of await this.readGroups()) {
        const file = group.files.find(
          file =>
            file.downloadId === downloadId ||
            file.previousDownloadIds?.includes(downloadId)
        )
        if (!file) continue
        if (file.downloadId === downloadId && file.state === 'failed') {
          this.queueRetry(file, await this.getSession())
          await this.store.save(group)
        }
        return true
      }
      return false
    })
  }

  advance(): Promise<boolean> {
    return this.serialize(async () => {
      const session = await this.getSession()
      const groups = await this.readGroups()
      let active = groups
        .flatMap(group => group.files)
        .filter(file => file.state === 'downloading').length

      for (const group of groups) {
        for (const file of group.files) {
          if (active >= this.parallelDownloads)
            return this.hasPendingWork(groups, session)
          const action = this.pendingTransfer(group, file, session)
          if (!action) continue
          if (action === 'resume' && file.downloadId !== undefined) {
            file.resumeSession = undefined
            const error = await this.controlTransfer(
              file,
              file.downloadId,
              'resume'
            )
            if (error) file.error = error
            await this.store.save(group)
            if (file.state === 'downloading') active++
            continue
          }

          file.state = 'submitting'
          file.retrySession = undefined
          await this.store.save(group)
          let transfer: DownloadTransfer
          try {
            transfer = await this.transfer.start(file)
          } catch (error) {
            transfer = { state: 'failed', error: errorMessage(error) }
          }
          Object.assign(file, transfer)
          await this.store.save(group)
          if (transfer.state === 'downloading') active++
        }
      }
      return this.hasPendingWork(groups, session)
    })
  }

  private hasPendingWork(groups: DownloadTaskGroup[], session: string) {
    return groups.some(
      group =>
        group.files.some(file => this.pendingTransfer(group, file, session)) ||
        this.completedHistoryFiles(group).length > 0
    )
  }

  private pendingTransfer(
    group: DownloadTaskGroup,
    file: DownloadTask,
    session: string
  ) {
    if (
      file.resumeSession === session &&
      file.downloadId !== undefined &&
      file.canResume &&
      (file.state === 'paused' || file.state === 'failed')
    )
      return 'resume'
    if (
      file.state === 'queued' &&
      (group.runSession === session || file.retrySession === session)
    )
      return 'start'
  }

  private queueRetry(file: DownloadTask, session: string) {
    file.state = 'queued'
    file.retrySession = session
    file.resumeSession = undefined
    if (file.downloadId !== undefined) {
      ;(file.previousDownloadIds ??= []).push(file.downloadId)
    }
    file.downloadId = undefined
    file.error = undefined
    file.canResume = undefined
    file.bytesReceived = undefined
    file.totalBytes = undefined
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation)
    this.pending = result.catch(() => undefined)
    return result
  }

  private async saveGroup(
    kind: DownloadTaskGroup['kind'],
    files: (DownloadTaskTarget & DownloadTransfer)[],
    preparationFailures: DownloadPreparationFailure[],
    preparation?: BatchPreparation
  ) {
    const id = preparation?.id ?? crypto.randomUUID()
    if (preparation?.id && (await this.store.get(id)))
      throw new Error('This download batch already exists.')
    await this.store.save({
      id,
      kind,
      createdAt: Date.now(),
      runSession: await this.getSession(),
      files: files.map(file => ({ ...file, id: crypto.randomUUID() })),
      preparationFailures,
      preparation: preparation && {
        processed: 0,
        total: preparation.total,
        pendingPosts: preparation.posts,
      },
    })
    if (preparation) this.preparing.add(id)
    return id
  }

  private progressOf(
    id: string,
    preparation: DownloadTaskGroup['preparation']
  ): DownloadPreparationProgress | undefined {
    if (!preparation) return
    const running = this.preparing.has(id)
    return {
      processed: preparation.processed,
      total: preparation.total,
      interrupted:
        !preparation.pendingPosts &&
        preparation.processed < preparation.total &&
        !running,
      ...(preparation.pendingPosts && {
        pendingLookup: preparation.pendingPosts.length,
        running,
      }),
    }
  }

  private async readGroups() {
    const groups = (await this.store.list()).sort(
      (a, b) => a.createdAt - b.createdAt
    )
    for (const group of groups) {
      let changed = false
      for (const file of group.files) {
        if (file.state === 'submitting') {
          file.state = 'failed'
          file.error = 'The browser did not confirm this download.'
          changed = true
        } else if (
          file.downloadId !== undefined &&
          (file.state === 'downloading' ||
            file.state === 'paused' ||
            file.canResume)
        ) {
          const transfer = await this.transfer.inspect(file.downloadId)
          changed ||=
            file.state !== transfer.state ||
            file.canResume !== transfer.canResume
          Object.assign(file, transfer)
        }
      }
      const recorded = await this.recordCompletedHistory(group)
      if (changed || recorded) await this.store.save(group)
    }
    return groups
  }

  private completedHistoryFiles(group: DownloadTaskGroup) {
    if (!this.history || !group.files.some(file => file.historyOnCompletion))
      return []
    const complete = postCompletion(group)
    return group.files.filter(
      file => file.historyOnCompletion && complete.get(file.post.tweetId)
    )
  }

  private async recordCompletedHistory(group: DownloadTaskGroup) {
    let recorded = false
    for (const file of this.completedHistoryFiles(group)) {
      if (!file.historyOnCompletion || !this.history) continue
      try {
        const error = await this.history.save(
          DownloadHistory.fromCompletedPost(file.historyOnCompletion)
        )
        if (error) throw error
        delete file.historyOnCompletion
        recorded = true
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Could not save completed download history.', error)
      }
    }
    return recorded
  }

  private async controlTransfer(
    file: DownloadTask,
    id: number,
    action: DownloadTaskControl
  ) {
    try {
      if (action === 'pause' && file.state === 'downloading') {
        await this.transfer.pause(id)
      } else if (
        action === 'resume' &&
        file.canResume &&
        file.state !== 'downloading'
      ) {
        await this.transfer.resume(id)
      } else return
      Object.assign(file, await this.transfer.inspect(id))
    } catch (error) {
      Object.assign(file, await this.transfer.inspect(id))
      if (file.state !== 'complete') return errorMessage(error)
    }
  }
}

function postCompletion(group: DownloadTaskGroup) {
  const completed = new Map<string, boolean>()
  for (const file of group.files) {
    const id = file.post.tweetId
    completed.set(
      id,
      completed.get(id) !== false &&
        file.state === 'complete' &&
        !file.hasUnavailableMedia
    )
  }
  for (const { post } of group.preparationFailures)
    completed.set(post.tweetId, false)
  for (const post of group.preparation?.pendingPosts ?? [])
    completed.set(post.tweetId, false)
  return completed
}
