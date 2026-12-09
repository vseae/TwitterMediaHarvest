/** @jest-environment jsdom */
import { WebExtAction } from '#libs/webExtMessage'
import { BrowsedMediaPosts } from './browsedMediaPosts'
import XMediaObserver from './observers/XMediaObserver'
import { fireEvent, screen, waitFor } from '@testing-library/dom'
import { runtime } from 'webextension-polyfill'

jest.mock(
  '#assets/icons/twitter-download.svg',
  () => '<svg viewBox="0 0 24 24"></svg>'
)

test('finds a video in the new X timeline and adds a download button to its post controls', async () => {
  document.body.innerHTML = `
    <main>
      <div role="link" data-navigation-stop data-href="/alice/status/10">
        <a aria-hidden="true" href="/alice/status/10"></a>
        <div data-ujs-media-wrapper>
          <video></video>
          <div role="group" aria-label="Video timeline"><div role="slider"></div></div>
        </div>
        <div role="group" aria-label="41 replies">
          <div><button class="x-engagement-button"><svg></svg></button></div>
          <a href="/alice/status/10/analytics"></a>
        </div>
      </div>
    </main>
  `
  const send = jest
    .spyOn(runtime, 'sendMessage')
    .mockResolvedValue({ status: 'ok', payload: { isExist: false } })
  try {
    const posts = new BrowsedMediaPosts().collect(
      new URL('https://x.com/alice'),
      document.querySelector('main')
    )
    new XMediaObserver().observe()
    const actionBar = screen.getByRole('group', { name: '41 replies' })
    const button = await waitFor(() => {
      const control = actionBar.querySelector(
        '[data-testid="harvester-button"]'
      )
      if (!control)
        throw new Error('Download button missing from post controls')
      return control
    })

    expect({ posts, button: !!button }).toMatchObject({
      posts: [{ screenName: 'alice', tweetId: '10' }],
      button: true,
    })
    fireEvent.click(button!)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        action: WebExtAction.DownloadMedia,
        payload: { screenName: 'alice', tweetId: '10' },
      })
    )
  } finally {
    document.body.replaceChildren()
    send.mockRestore()
  }
})

test('collects new X photo posts and skips posts containing only quoted media', () => {
  const list = document.createElement('main')
  list.innerHTML = `
    <div role="link" data-navigation-stop data-href="/alice/status/10">
      <a data-ujs-media-wrapper href="/alice/status/10/photo/1">
        <img src="https://pbs.twimg.com/media/photo">
      </a>
    </div>
    <div role="link" data-navigation-stop data-href="/alice/status/11">
      <div role="link" data-href="/bob/status/12">
        <div data-ujs-media-wrapper><video></video></div>
      </div>
    </div>
  `
  expect(
    new BrowsedMediaPosts().collect(new URL('https://x.com/alice/media'), list)
  ).toMatchObject([
    {
      screenName: 'alice',
      tweetId: '10',
      thumbnail: 'https://pbs.twimg.com/media/photo',
    },
  ])
})

test('retains one entry per media post until the current X page changes', () => {
  const posts = new BrowsedMediaPosts()
  const grid = document.createElement('div')
  grid.innerHTML = `
    <a href="/alice/status/10/photo/1"><img src="https://pbs.twimg.com/media/a"></a>
    <a href="/alice/status/10/photo/2"><img src="https://pbs.twimg.com/media/b"></a>
    <a href="/alice/status/11/video/1"></a>
  `
  const profile = new URL('https://x.com/alice/media')
  posts.collect(profile, grid)
  grid.firstElementChild?.remove()
  grid.lastElementChild?.remove()
  expect(posts.collect(profile, grid)).toMatchObject([
    { screenName: 'alice', tweetId: '10' },
    { screenName: 'alice', tweetId: '11' },
  ])
  grid.replaceChildren()
  expect(posts.collect(new URL('https://x.com/home'), grid)).toEqual([])
})

test.each(['/home', '/search?q=fixture', '/i/bookmarks', '/alice'])(
  'collects media posts on %s',
  path => {
    const list = document.createElement('div')
    list.innerHTML = `
      <article>
        <div data-testid="User-Name"><a href="/alice/status/10"><time></time></a></div>
        <a href="/alice/status/10/photo/1"></a>
      </article>
      <article>
        <div data-testid="User-Name"><a href="/alice/status/11"><time></time></a></div>
      </article>
    `
    const posts = new BrowsedMediaPosts()
    expect(posts.collect(new URL(path, 'https://x.com'), list)).toMatchObject([
      { screenName: 'alice', tweetId: '10' },
    ])
    expect(
      posts.collect(new URL('/another/media', 'https://x.com'), list)
    ).toEqual([])
  }
)
