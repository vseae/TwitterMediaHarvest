/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
const labelAttribute = 'data-mh-media-label'
const menuAttributes = ['aria-label', 'aria-haspopup', 'aria-expanded']

export function unifyProfileMediaTab(document: Document) {
  let profile: string | undefined
  let label = ''
  let tab: HTMLButtonElement | undefined
  let originalAttributes: (string | null)[] = []

  function restoreTab() {
    if (!tab) return
    tab.removeAttribute(labelAttribute)
    for (const [index, attribute] of menuAttributes.entries()) {
      const value = originalAttributes[index]
      if (value === null) tab.removeAttribute(attribute)
      else tab.setAttribute(attribute, value)
    }
    tab = undefined
  }

  function updateTab() {
    const repliesPath = `/${profile?.toLowerCase()}/with_replies`
    const tabs = [...document.querySelectorAll('main [role="tablist"]')].find(
      list =>
        [...list.querySelectorAll<HTMLAnchorElement>('a[href]')].some(
          link => link.pathname.toLowerCase() === repliesPath
        )
    )
    const selected =
      tabs?.querySelector<HTMLButtonElement>(
        `button[role="tab"][aria-selected="true"]:is([aria-haspopup="menu"], [${labelAttribute}])`
      ) ?? undefined
    if (tab !== selected) {
      restoreTab()
      tab = selected
      originalAttributes = menuAttributes.map(
        attribute => tab?.getAttribute(attribute) ?? null
      )
    }
    if (!tab) return
    if (tab.getAttribute(labelAttribute) !== label)
      tab.setAttribute(labelAttribute, label)
    if (tab.getAttribute('aria-label') !== label)
      tab.setAttribute('aria-label', label)
    tab.removeAttribute('aria-haspopup')
    tab.removeAttribute('aria-expanded')
  }

  const observer = new MutationObserver(updateTab)
  function blockFilterMenu(event: Event) {
    if (!tab?.contains(event.target as Node)) return
    if (
      event instanceof KeyboardEvent &&
      !['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)
    )
      return
    if (event.type === 'click' || event.type === 'keydown')
      event.preventDefault()
    event.stopImmediatePropagation()
  }
  for (const event of ['click', 'pointerdown', 'mousedown', 'keydown']) {
    document.addEventListener(event, blockFilterMenu, true)
  }

  return (activeProfile: string | undefined, mediaLabel: string) => {
    profile = activeProfile
    label = mediaLabel
    if (!profile) {
      observer.disconnect()
      restoreTab()
      return
    }
    updateTab()
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href', 'aria-selected', ...menuAttributes],
    })
  }
}
