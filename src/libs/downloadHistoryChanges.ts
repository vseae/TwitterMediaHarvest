/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import { type Storage, storage } from 'webextension-polyfill'

export const downloadHistoryChangeKey = 'downloadHistoryRevision'

type HistoryChange = { refreshOpenPosts?: boolean; tweetId?: string }

export async function notifyDownloadHistoryChanged(change: HistoryChange = {}) {
  try {
    await storage.local.set({
      [downloadHistoryChangeKey]: { revision: crypto.randomUUID(), ...change },
    })
  } catch (error) {
    // The history transaction has already committed.
    // eslint-disable-next-line no-console
    console.error(
      'Could not notify listeners of the download history change.',
      error
    )
  }
}

export function onDownloadHistoryChanged(
  refresh: (change: HistoryChange) => void
) {
  const onChanged: ListenerOf<Storage.Static['onChanged']> = (
    changes,
    areaName
  ) => {
    const change = changes[downloadHistoryChangeKey]?.newValue as
      | HistoryChange
      | undefined
    if (areaName === 'local' && change) refresh(change)
  }
  storage.onChanged.addListener(onChanged)
}

export function onDownloadHistoryEdited(refresh: () => void) {
  onDownloadHistoryChanged(change => {
    if (change.refreshOpenPosts) refresh()
  })
}
