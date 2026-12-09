/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import type {
  DownloadPreparationFailure,
  DownloadTask,
  DownloadTaskControl,
  DownloadTaskGroup,
  DownloadTaskGroupView,
  DownloadTaskTarget,
  DownloadTransfer,
} from '#domain/valueObjects/downloadTask'

type TaskStore = {
  list(): Promise<DownloadTaskGroup[]>
  save(group: DownloadTaskGroup): Promise<void>
}

type BrowserTransfer = {
  start(target: DownloadTaskTarget): Promise<DownloadTransfer>
  inspect(id: number): Promise<DownloadTransfer>
  pause(id: number): Promise<void>
  resume(id: number): Promise<void>
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export class ManageDownloadTasks {
  private pending: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly store: TaskStore,
    private readonly transfer: BrowserTransfer,
    private readonly getSession: () => Promise<string>,
    private readonly parallelDownloads = 3
  ) {}

  enqueue(
    targets: DownloadTaskTarget[],
    preparationFailures: DownloadPreparationFailure[]
  ): Promise<string> {
    return this.serialize(async () =>
      this.saveGroup(
        'batch',
        targets.map(target => ({ ...target, state: 'queued' })),
        preparationFailures
      )
    )
  }

  recordSingle(
    files: (DownloadTaskTarget & DownloadTransfer)[]
  ): Promise<string> {
    return this.serialize(() => this.saveGroup('single', files, []))
  }

  list(): Promise<DownloadTaskGroupView[]> {
    return this.serialize(async () => {
      const session = await this.getSession()
      const groups = await this.readGroups()
      return groups.reverse().map(({ runSession, ...group }) => ({
        ...group,
        paused:
          runSession !== session &&
          group.files.some(
            file => file.state === 'queued' && file.retrySession !== session
          ),
      }))
    })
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
        if (action === 'pause') file.retrySession = undefined
        if (action === 'retry' && file.state === 'failed') {
          this.queueRetry(file, session)
        } else if (file.downloadId !== undefined) {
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
            return this.hasQueuedWork(groups, session)
          if (
            file.state !== 'queued' ||
            (group.runSession !== session && file.retrySession !== session)
          )
            continue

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
      return this.hasQueuedWork(groups, session)
    })
  }

  private hasQueuedWork(groups: DownloadTaskGroup[], session: string) {
    return groups.some(group =>
      group.files.some(
        file =>
          file.state === 'queued' &&
          (group.runSession === session || file.retrySession === session)
      )
    )
  }

  private queueRetry(file: DownloadTask, session: string) {
    file.state = 'queued'
    file.retrySession = session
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
    preparationFailures: DownloadPreparationFailure[]
  ) {
    const id = crypto.randomUUID()
    await this.store.save({
      id,
      kind,
      createdAt: Date.now(),
      runSession: await this.getSession(),
      files: files.map(file => ({ ...file, id: crypto.randomUUID() })),
      preparationFailures,
    })
    return id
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
      if (changed) await this.store.save(group)
    }
    return groups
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
