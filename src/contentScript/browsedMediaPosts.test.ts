/** @jest-environment jsdom */
import { BrowsedMediaPosts } from './browsedMediaPosts'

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
