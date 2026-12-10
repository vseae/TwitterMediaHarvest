/** @jest-environment jsdom */
import type {
  DownloadTaskGroupView,
  DownloadTaskState,
} from '#domain/valueObjects/downloadTask'
import { DownloadTasks } from './DownloadTasks'
import { fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { runtime } from 'webextension-polyfill'

const makeGroup = (
  id: string,
  ...states: DownloadTaskState[]
): DownloadTaskGroupView => ({
  id,
  kind: 'single',
  createdAt: 0,
  paused: false,
  preparationFailures: [],
  files: states.map((state, index) => ({
    id: `${id}-${index}`,
    filename: `${id}-${index}.jpg`,
    post: { screenName: id, tweetId: '1' },
    url: 'https://pbs.twimg.com/media/fixture.jpg',
    saveAs: false,
    state,
  })),
})

it('shows only fully prepared, fully downloaded groups as completed', async () => {
  const sendMessage = jest.spyOn(runtime, 'sendMessage').mockResolvedValue({
    status: 'ok',
    payload: {
      groups: [
        makeGroup('finished', 'complete'),
        makeGroup('retryable', 'complete', 'failed'),
        makeGroup('external', 'sent-to-aria2'),
        {
          ...makeGroup('preparing', 'complete'),
          preparation: { processed: 1, total: 2, interrupted: false },
        },
      ],
    },
  })

  try {
    const { rerender } = render(<DownloadTasks />)
    expect(
      await screen.findByRole('heading', { name: /@retryable/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /Retry failed files/ })
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: /@preparing/ })).toBeVisible()
    expect(screen.getByRole('heading', { name: /@external/ })).toBeVisible()
    expect(screen.queryByRole('heading', { name: /@finished/ })).toBeNull()

    rerender(<DownloadTasks completed />)
    expect(screen.getByRole('heading', { name: /@finished/ })).toBeVisible()
    expect(screen.getAllByRole('heading')).toHaveLength(1)
  } finally {
    sendMessage.mockRestore()
  }
})

it('paginates completed download groups 20 at a time', async () => {
  const sendMessage = jest.spyOn(runtime, 'sendMessage').mockResolvedValue({
    status: 'ok',
    payload: {
      groups: Array.from({ length: 21 }, (_, index) =>
        makeGroup(`completed-${21 - index}`, 'complete')
      ),
    },
  })

  try {
    render(<DownloadTasks completed />)

    expect(await screen.findByText('1 / 2')).toBeVisible()
    expect(screen.getAllByRole('heading')).toHaveLength(20)
    expect(
      screen.getByRole('heading', { name: '@completed-21 · 1' })
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: '@completed-1 · 1' })
    ).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Next page/ }))

    expect(screen.getByText('2 / 2')).toBeVisible()
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(
      screen.getByRole('heading', { name: '@completed-1 · 1' })
    ).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /Previous page/ }))

    expect(screen.getByText('1 / 2')).toBeVisible()
    expect(screen.getAllByRole('heading')).toHaveLength(20)
  } finally {
    sendMessage.mockRestore()
  }
})
