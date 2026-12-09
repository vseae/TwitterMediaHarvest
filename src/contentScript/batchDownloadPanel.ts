/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
import icon from '#assets/icons/icon.svg'
import type { DownloadPreparationProgress } from '#domain/valueObjects/downloadTask'
import { getText as i18n } from '#libs/i18n'
import {
  type BrowsedMediaSnapshot,
  type DownloadTaskPreview,
  requestDownloadTasks,
  startBatchDownload,
} from '#libs/webExtMessage/messages/downloadTasks'
import { batchDownloadPanelStyles } from './batchDownloadPanelStyles'

const make = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className = '',
  text = ''
) => {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}

const makeCheckbox = () => {
  const input = make('input')
  input.type = 'checkbox'
  return input
}

export function mountBatchDownloadPanel() {
  const host = make('div')
  host.dataset.mhBatchDownload = ''
  host.hidden = true
  const shadow = host.attachShadow({ mode: 'open' })
  if (typeof CSSStyleSheet.prototype.replaceSync === 'function') {
    const stylesheet = new CSSStyleSheet()
    stylesheet.replaceSync(batchDownloadPanelStyles)
    shadow.adoptedStyleSheets = [stylesheet]
  } else {
    shadow.append(make('style', '', batchDownloadPanelStyles))
  }

  const title = i18n('Download browsed posts', 'downloadTasks')
  const launcher = make('button', 'launcher')
  launcher.type = 'button'
  launcher.title = title
  launcher.setAttribute('aria-label', title)
  launcher.setAttribute('aria-expanded', 'false')
  const logo = new DOMParser().parseFromString(
    icon,
    'image/svg+xml'
  ).documentElement
  logo.setAttribute('aria-hidden', 'true')
  launcher.append(logo)

  const panel = make('section', 'panel')
  panel.id = 'mh-batch-panel'
  panel.hidden = true
  panel.tabIndex = -1
  launcher.setAttribute('aria-controls', panel.id)
  const heading = make('h2', '', title)
  heading.id = 'mh-batch-heading'
  panel.setAttribute('aria-labelledby', heading.id)
  const selectAll = make('label', 'check-all')
  const all = makeCheckbox()
  selectAll.append(all, i18n('Select all posts', 'downloadTasks'))
  const list = make('ul')
  const count = make('span', 'count')
  count.setAttribute('aria-live', 'polite')
  const start = make('button', 'primary')
  start.type = 'button'
  const lookup = make('button', 'secondary')
  lookup.type = 'button'
  const footer = make('footer')
  footer.append(count, start, lookup)
  const notice = make('p', 'notice')
  notice.setAttribute('role', 'status')
  notice.hidden = true
  panel.append(heading, notice, selectAll, list, footer)
  shadow.append(launcher, panel)
  document.body.append(host)

  let page = ''
  let postCount = 0
  let preview: DownloadTaskPreview | undefined
  let selected = new Set<string>()
  let preparing = false
  let progress: DownloadPreparationProgress | undefined
  let previewVersion = 0
  let refreshTimer: ReturnType<typeof setTimeout> | undefined

  function announce(message: string, kind = '') {
    notice.dataset.kind = kind
    notice.textContent = message
    notice.hidden = !message
  }

  function renderControls() {
    const total = preview?.posts.length ?? 0
    const ready = selectedPosts(true).length
    const missing = selected.size - ready
    selectAll.hidden = footer.hidden = total === 0
    all.checked = total > 0 && selected.size === total
    all.indeterminate = selected.size > 0 && selected.size < total
    all.disabled = preparing
    start.disabled = preparing || ready === 0
    lookup.disabled = preparing || missing === 0
    lookup.hidden = missing === 0
    start.textContent = preparing
      ? i18n('Preparing files', 'downloadTasks') +
        (progress ? ` · ${progress.processed}/${progress.total}` : '')
      : i18n('Download ready posts ({{count}})', 'downloadTasks', {
          count: String(ready),
        })
    lookup.textContent = i18n('Look up posts ({{count}})', 'downloadTasks', {
      count: String(missing),
    })
    count.textContent = i18n(
      '{{ready}} ready · {{missing}} need lookup',
      'downloadTasks',
      {
        ready: String(ready),
        missing: String(missing),
      }
    )
    for (const checkbox of list.querySelectorAll('input')) {
      checkbox.checked = selected.has(checkbox.value)
      checkbox.disabled = preparing
    }
  }

  function selectedPosts(hasCachedMedia: boolean) {
    return (preview?.posts ?? [])
      .filter(
        post =>
          selected.has(post.tweetId) && post.hasCachedMedia === hasCachedMedia
      )
      .map(post => post.tweetId)
  }

  function renderPosts() {
    list.replaceChildren(
      ...(preview?.posts ?? []).map(post => {
        const item = make('li')
        const row = make('label', 'post')
        const box = makeCheckbox()
        box.value = post.tweetId
        box.addEventListener('change', () => {
          if (box.checked) selected.add(post.tweetId)
          else selected.delete(post.tweetId)
          renderControls()
        })
        row.append(box)
        if (post.thumbnail) {
          const image = make('img')
          image.src = post.thumbnail
          image.alt = ''
          image.loading = 'lazy'
          row.append(image)
        }
        const copy = make('span', 'post-copy')
        copy.append(make('strong', '', `@${post.screenName} · ${post.tweetId}`))
        if (post.excerpt) copy.append(make('span', 'excerpt', post.excerpt))
        if (post.hasHistory) {
          copy.append(
            make(
              'span',
              'history',
              i18n('Has download history', 'downloadTasks')
            )
          )
        }
        if (!post.hasCachedMedia)
          copy.append(
            make('span', 'lookup', i18n('Needs lookup', 'downloadTasks'))
          )
        row.append(copy)
        item.append(row)
        return item
      })
    )
    renderControls()
  }

  async function refresh(keepNotice = false) {
    const version = ++previewVersion
    if (!preview && !keepNotice)
      announce(i18n('Loading download tasks', 'downloadTasks'))
    try {
      const next = await requestDownloadTasks('preview', {})
      if (version !== previewVersion || panel.hidden || next.page !== page)
        return
      const known = new Set(preview?.posts.map(post => post.tweetId))
      selected = new Set(
        next.posts
          .filter(post =>
            known.has(post.tweetId)
              ? selected.has(post.tweetId)
              : !post.hasHistory
          )
          .map(post => post.tweetId)
      )
      preview = next
      if (!keepNotice) {
        announce(
          next.posts.length
            ? ''
            : i18n(
                'No media posts have been loaded on this page yet.',
                'downloadTasks'
              )
        )
      }
      renderPosts()
    } catch (error) {
      if (version === previewVersion) announce(String(error), 'error')
    }
  }

  function close(restoreFocus: boolean) {
    panel.hidden = true
    launcher.setAttribute('aria-expanded', 'false')
    clearTimeout(refreshTimer)
    previewVersion++
    if (restoreFocus) launcher.focus()
  }

  launcher.addEventListener('click', () => {
    if (!panel.hidden) {
      close(false)
      return
    }
    panel.hidden = false
    launcher.setAttribute('aria-expanded', 'true')
    panel.focus()
    if (!preparing) {
      preview = undefined
      selected.clear()
      renderPosts()
      void refresh()
    }
  })
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    close(true)
  })

  all.addEventListener('change', () => {
    selected = new Set(
      all.checked ? preview?.posts.map(post => post.tweetId) : []
    )
    renderControls()
  })
  async function submit(lookupMissing: boolean) {
    const postIds = selectedPosts(!lookupMissing)
    if (preparing || !postIds.length) return
    const sourcePage = page
    preparing = true
    progress = undefined
    clearTimeout(refreshTimer)
    previewVersion++
    announce('')
    renderControls()
    try {
      const result = await startBatchDownload(
        {
          page,
          postIds,
          ...(lookupMissing && { lookup: true }),
        },
        update => {
          if (page !== sourcePage) return
          progress = update
          renderControls()
        }
      )
      if (page === sourcePage) {
        for (const id of postIds) selected.delete(id)
        announce(
          result.pendingLookup
            ? i18n(
                'The batch is saved. Continue lookup in the extension settings under History.',
                'downloadTasks'
              )
            : i18n(
                'The batch is saved. You can close the X tab.',
                'downloadTasks'
              ),
          'success'
        )
        if (!panel.hidden) void refresh(true)
      }
    } catch (error) {
      if (page === sourcePage) announce(String(error), 'error')
    } finally {
      preparing = false
      renderControls()
    }
  }

  start.addEventListener('click', () => void submit(false))
  lookup.addEventListener('click', () => void submit(true))

  function refreshMedia() {
    if (panel.hidden || preparing) return
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => void refresh(), 150)
  }

  return {
    refreshMedia,
    update(snapshot: BrowsedMediaSnapshot) {
      if (page !== snapshot.page) {
        close(false)
        page = snapshot.page
        preview = undefined
        selected.clear()
        announce('')
        renderPosts()
      } else if (snapshot.posts.length !== postCount) refreshMedia()
      postCount = snapshot.posts.length
      host.hidden = !snapshot.supported
    },
  }
}
