/** @jest-environment jsdom */
import { mountBatchDownloadPanel } from './batchDownloadPanel'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import { runtime } from 'webextension-polyfill'

jest.mock(
  '#assets/icons/icon.svg',
  () => '<svg xmlns="http://www.w3.org/2000/svg" />'
)

const page = 'https://x.com/home'
const posts = [
  {
    screenName: 'alice',
    tweetId: '10',
    excerpt: 'First image',
    hasCachedMedia: true,
  },
  {
    screenName: 'bob',
    tweetId: '11',
    excerpt: 'Saved video',
    hasCachedMedia: false,
  },
]

test('restores the batch launcher after the page removes its host', () => {
  const panel = mountBatchDownloadPanel()
  const snapshot = { page, supported: true, posts }
  panel.update(snapshot)

  const host = document.querySelector<HTMLElement>('[data-mh-batch-download]')!
  const launcher = host.shadowRoot!.querySelector('button[aria-controls]')
  host.remove()

  try {
    panel.update(snapshot)
    expect(document.querySelector('[data-mh-batch-download]')).toBe(host)
    expect(launcher).toBeVisible()

    panel.update(snapshot)
    expect(document.querySelectorAll('[data-mh-batch-download]')).toHaveLength(
      1
    )
  } finally {
    host.remove()
  }
})

test('downloads checked cached posts and looks up missing posts only on request', async () => {
  const send = jest
    .spyOn(runtime, 'sendMessage')
    .mockImplementation(message => {
      const { command } = (message as { payload: { command: string } }).payload
      return Promise.resolve({
        status: 'ok',
        payload:
          command === 'preview'
            ? {
                page,
                supported: true,
                posts: posts.map((post, index) => ({
                  ...post,
                  hasHistory: index === 1,
                })),
              }
            : { id: 'batch-id' },
      })
    })
  const panel = mountBatchDownloadPanel()
  panel.update({ page, supported: true, posts })

  const host = document.querySelector<HTMLElement>('[data-mh-batch-download]')!
  const shadow = host.shadowRoot!
  const launcher = shadow.querySelector<HTMLButtonElement>(
    'button[aria-controls]'
  )!
  expect(launcher).toHaveAccessibleName(/Download browsed posts/)
  fireEvent.click(launcher)
  const ui = within(shadow.querySelector('section')!)
  const first = await ui.findByRole('checkbox', { name: /alice/ })
  const saved = ui.getByRole('checkbox', { name: /bob/ })
  expect(first).toBeChecked()
  expect(saved).not.toBeChecked()

  fireEvent.click(saved)
  fireEvent.click(
    ui.getByRole('button', { name: /Download ready posts \(1\)/ })
  )
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      action: 'download-tasks',
      payload: {
        command: 'start',
        page,
        postIds: ['10'],
        id: expect.any(String),
      },
    })
  )
  await ui.findByText(/The batch is saved/)
  fireEvent.click(ui.getByRole('button', { name: /Look up posts \(1\)/ }))
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      action: 'download-tasks',
      payload: {
        command: 'start',
        page,
        postIds: ['11'],
        lookup: true,
        id: expect.any(String),
      },
    })
  )
  panel.update({
    page: 'https://x.com/alice/status/10',
    supported: false,
    posts: [],
  })
  expect(host.hidden).toBe(true)

  host.remove()
  send.mockRestore()
})

test('hides downloaded posts from the list, counts and batch submission', async () => {
  const send = jest
    .spyOn(runtime, 'sendMessage')
    .mockImplementation(async message => {
      const { command } = (message as { payload: { command: string } }).payload
      return {
        status: 'ok',
        payload:
          command === 'preview'
            ? {
                page,
                supported: true,
                posts: posts.map((post, index) => ({
                  ...post,
                  hasCachedMedia: true,
                  hasHistory: index === 1,
                })),
              }
            : { id: 'batch-id' },
      }
    })
  const panel = mountBatchDownloadPanel()
  panel.update({ page, supported: true, posts })
  const host = document.querySelector<HTMLElement>('[data-mh-batch-download]')!
  const shadow = host.shadowRoot!

  try {
    fireEvent.click(shadow.querySelector('button[aria-controls]')!)
    const ui = within(shadow.querySelector('section')!)
    const downloaded = await ui.findByRole('checkbox', { name: /bob/ })
    fireEvent.click(downloaded)
    const hide = ui
      .getByText(/Hide downloaded posts/)
      .closest('label')!
      .querySelector('input')!
    fireEvent.click(hide)

    expect(ui.queryByRole('checkbox', { name: /bob/ })).not.toBeInTheDocument()
    expect(
      ui
        .getByText(/Select all posts/)
        .closest('label')!
        .querySelector('input')
    ).toBeChecked()
    fireEvent.click(
      ui.getByRole('button', { name: /Download ready posts \(1\)/ })
    )
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        action: 'download-tasks',
        payload: {
          command: 'start',
          page,
          postIds: ['10'],
          id: expect.any(String),
        },
      })
    )
    await ui.findByText(/The batch is saved/)

    fireEvent.click(hide)
    expect(ui.getByRole('checkbox', { name: /bob/ })).toBeInTheDocument()
  } finally {
    host.remove()
    send.mockRestore()
  }
})
