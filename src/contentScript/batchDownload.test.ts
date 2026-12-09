/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://x.com/alice/media"}
 */
import { downloadHistoryChangeKey } from '#libs/downloadHistoryChanges'
import { WebExtAction } from '#libs/webExtMessage'
import { emitStorageChange } from '#mocks/storageOnChanged'
import { waitFor, within } from '@testing-library/dom'
import { runtime } from 'webextension-polyfill'

jest.mock(
  '#assets/icons/icon.svg',
  () => '<svg xmlns="http://www.w3.org/2000/svg" />'
)

test('marks grid tiles from history and updates them after a download or a tile change', async () => {
  const downloaded = new Set(['10'])
  const send = jest
    .spyOn(runtime, 'sendMessage')
    .mockImplementation(async message => {
      const { action, payload } = message as {
        action: string
        payload: { tweetId: string }
      }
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
        <div role="link" data-href="/alice/status/11"><video></video></div>
      </div>
    </div></main>`
  const first = within(document.getElementById('first')!)
  const secondTile = document.getElementById('second')!
  const second = within(secondTile)
  const badge = /_Downloaded>/

  try {
    const { readBrowsedMediaPosts } = await import('./batchDownload')
    expect(readBrowsedMediaPosts?.().posts.map(post => post.tweetId)).toEqual([
      '10',
      '11',
    ])
    expect(await first.findByText(badge)).toBeVisible()
    expect(second.queryByText(badge)).not.toBeInTheDocument()

    downloaded.add('11')
    emitStorageChange({
      [downloadHistoryChangeKey]: { newValue: { tweetId: '11' } },
    })
    expect(await second.findByText(badge)).toBeVisible()
    expect(first.getAllByText(badge)).toHaveLength(1)

    secondTile
      .querySelector('[data-href]')!
      .setAttribute('data-href', '/alice/status/12')
    await waitFor(() =>
      expect(second.queryByText(badge)).not.toBeInTheDocument()
    )

    downloaded.delete('10')
    emitStorageChange({
      [downloadHistoryChangeKey]: { newValue: { refreshOpenPosts: true } },
    })
    await waitFor(() =>
      expect(first.queryByText(badge)).not.toBeInTheDocument()
    )
  } finally {
    document.body.replaceChildren()
    send.mockRestore()
  }
})
