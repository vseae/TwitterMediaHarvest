/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://x.com/alice/media?filter=photo"}
 */
import { mixProfileMedia } from './mixProfileMedia'
import { fireEvent, within } from '@testing-library/dom'

it('keeps one accessible Media tab and suppresses the native filter menu', () => {
  document.body.innerHTML = `
    <main><div role="tablist">
      <a role="tab" href="/alice/with_replies">Replies</a>
      <button role="tab" aria-selected="true" aria-haspopup="menu" aria-expanded="false">
        <span>Photos</span><span data-tab-underline></span>
      </button>
    </div><div role="list"><div role="listitem"></div></div></main>
  `
  const page = window as Window & { __TSR_ROUTER__?: unknown }
  let resolved: (() => void) | undefined
  mixProfileMedia(page)
  page.__TSR_ROUTER__ = {
    options: { context: { i18n: { t: () => 'Media' } } },
    subscribe: (_event: string, listener: () => void) => {
      resolved = listener
    },
  }
  try {
    resolved?.()
    const tabs = document.querySelector<HTMLElement>('[role="tablist"]')!
    const media = within(tabs).getByRole('tab', { name: 'Media' })
    const openMenu = jest.fn()
    media.addEventListener('click', openMenu)
    media.addEventListener('keydown', openMenu)
    fireEvent.click(media)
    fireEvent.keyDown(media, { key: 'ArrowDown' })
    expect(openMenu).not.toHaveBeenCalled()
    expect(media).toHaveAttribute('data-mh-media-label', 'Media')
    expect(media).not.toHaveAttribute('aria-haspopup')
    expect(media.querySelector('[data-tab-underline]')).toBeInTheDocument()
    expect(tabs.querySelector('[href="/alice/with_replies"]')).toBeVisible()
    expect(document.querySelectorAll('main > [role="list"]')).toHaveLength(1)

    history.replaceState(null, '', '/alice/with_replies')
    resolved?.()
    expect(media).not.toHaveAttribute('data-mh-media-label')
    expect(media).toHaveAttribute('aria-haspopup', 'menu')
  } finally {
    delete page.__TSR_ROUTER__
    document.body.replaceChildren()
  }
})
