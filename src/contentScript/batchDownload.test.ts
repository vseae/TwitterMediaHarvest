/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://x.com/alice/media"}
 */
import { downloadHistoryChangeKey } from '#libs/downloadHistoryChanges'
import { WebExtAction } from '#libs/webExtMessage'
import { emitStorageChange } from '#mocks/storageOnChanged'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import { runtime } from 'webextension-polyfill'

jest.mock(
  '#assets/icons/icon.svg',
  () => '<svg xmlns="http://www.w3.org/2000/svg" />'
)

jest.mock(
  '#assets/icons/twitter-download.svg',
  () => '<svg xmlns="http://www.w3.org/2000/svg" />'
)

test('downloads and redownloads grid posts and updates the buttons from history', async () => {
  const downloaded = new Set(['10'])
  const send = jest
    .spyOn(runtime, 'sendMessage')
    .mockImplementation(async message => {
      const { action, payload } = message as {
        action: string
        payload: { tweetId: string }
      }
      if (action === WebExtAction.DownloadMedia) return { status: 'ok' }
      if (action !== WebExtAction.CheckDownloadHistory)
        throw new Error('Unexpected request')
      return {
        status: 'ok',
        payload: { isExist: downloaded.has(payload.tweetId) },
      }
    })
  document.body.innerHTML = `
    <main><div role="list">
      <div id="first" role="listitem">
        <a href="/alice/status/10/photo/1"><img src="https://pbs.twimg.com/media/10"></a>
      </div>
      <div id="second" role="listitem">
        <div role="link" data-href="/bob/status/11"><video></video></div>
      </div>
    </div></main>`
  const firstTile = document.getElementById('first')!
  const first = within(firstTile)
  const secondTile = document.getElementById('second')!
  const second = within(secondTile)
  const badge = /_Downloaded>/
  const download = /^Translated<downloadTasks_Download>$/

  try {
    const { readBrowsedMediaPosts } = await import('./batchDownload')
    expect(readBrowsedMediaPosts?.().posts.map(post => post.tweetId)).toEqual([
      '10',
      '11',
    ])
    const redownload = await first.findByRole('button', { name: badge })
    const downloadVideo = second.getByRole('button', { name: download })
    expect(redownload).toHaveTextContent(badge)
    expect(redownload.parentElement).toBe(firstTile)
    expect(downloadVideo.parentElement).toBe(secondTile)
    const openTile = jest.fn()
    firstTile.addEventListener('click', openTile)
    secondTile.addEventListener('click', openTile)

    expect(fireEvent.click(redownload)).toBe(false)
    expect(fireEvent.click(downloadVideo)).toBe(false)
    expect(openTile).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith({
      action: WebExtAction.DownloadMedia,
      payload: { screenName: 'alice', tweetId: '10' },
    })
    expect(send).toHaveBeenCalledWith({
      action: WebExtAction.DownloadMedia,
      payload: { screenName: 'bob', tweetId: '11' },
    })
    await waitFor(() => expect(downloadVideo).toBeEnabled())
    expect(downloadVideo).toHaveAccessibleName(download)

    downloaded.add('11')
    emitStorageChange({
      [downloadHistoryChangeKey]: { newValue: { tweetId: '11' } },
    })
    expect(await second.findByRole('button', { name: badge })).toBe(
      downloadVideo
    )
    expect(first.getAllByRole('button', { name: badge })).toHaveLength(1)

    secondTile
      .querySelector('[data-href]')!
      .setAttribute('data-href', '/charlie/status/12')
    const reusedTileButton = await second.findByRole('button', {
      name: download,
    })
    fireEvent.click(reusedTileButton)
    expect(send).toHaveBeenCalledWith({
      action: WebExtAction.DownloadMedia,
      payload: { screenName: 'charlie', tweetId: '12' },
    })

    downloaded.delete('10')
    emitStorageChange({
      [downloadHistoryChangeKey]: { newValue: { refreshOpenPosts: true } },
    })
    expect(await first.findByRole('button', { name: download })).toBe(
      redownload
    )
  } finally {
    document.body.replaceChildren()
    send.mockRestore()
  }
})
