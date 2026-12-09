/** @jest-environment jsdom */
import type {
  DownloadTaskGroupView,
  DownloadTaskState,
} from '#domain/valueObjects/downloadTask'
import { DownloadTasks } from './DownloadTasks'
import { render, screen } from '@testing-library/react'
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
