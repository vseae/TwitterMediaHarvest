/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { downloadHistoryChangeKey } from '#libs/downloadHistoryChanges'
import type { IExternalStore } from './base'
import { type Storage, storage } from 'webextension-polyfill'

export interface StatsStore extends IExternalStore<number> {
  triggerChange: () => Promise<void>
}

export type CreateStoreParams = {
  getCount: () => Promise<number>
}

export const createStatsStore = ({
  getCount,
}: CreateStoreParams): StatsStore => {
  let count = 0
  let request = 0
  const listeners = new Set<() => void>()

  const triggerChange = async () => {
    const currentRequest = ++request
    const newCount = await getCount()
    if (currentRequest !== request || count === newCount) return
    count = newCount
    listeners.forEach(onChange => onChange())
  }

  const onStorageChanged: ListenerOf<Storage.Static['onChanged']> = (
    changes,
    areaName
  ) => {
    if (areaName === 'local' && downloadHistoryChangeKey in changes)
      triggerChange()
  }

  return {
    getSnapShot: () => count,
    triggerChange,
    subscribe: (onStoreChange: () => void) => {
      if (listeners.size === 0) {
        storage.onChanged.addListener(onStorageChanged)
        triggerChange()
      }
      listeners.add(onStoreChange)

      return () => {
        listeners.delete(onStoreChange)
        if (listeners.size === 0)
          storage.onChanged.removeListener(onStorageChanged)
      }
    },
  }
}
