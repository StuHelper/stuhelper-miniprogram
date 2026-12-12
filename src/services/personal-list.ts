import { RequestController } from './abort'
import { ApiError } from '@stuhelper/sdk/errors'
import { onLocaleReady, pageLocaleData, type Messages } from '../i18n/index'
import { formatGuardErrorMessage } from './guard'
import { getRuntime, type Runtime } from './runtime'
import { safeDecodeURIComponent } from './storage'

interface ListState<T> {
  items: T[]
  next: string
  loading: boolean
  saving: boolean
  error: string
}

interface ListPage<T> {
  data: ListState<T> & { listTarget: string }
  setData(patch: Partial<ListState<T> & { listTarget: string } & ReturnType<typeof pageLocaleData>>): void
}

interface PersonalList<T> {
  capability: string
  title: (messages: Messages) => string
  localize?: (item: T, t: Messages) => T
  read: (rt: Runtime, cursor: string, signal: AbortSignal, target: string) => Promise<{ items: T[]; next?: string }>
}

function empty<T>(): ListState<T> {
  return { items: [], next: '', error: '', loading: false, saving: false }
}

/** The same page can be opened twice in the navigation stack. Each instance owns its cursor history. */
export function personalList<T extends { id: string }>(options: PersonalList<T>) {
  const active = new WeakMap<ListPage<T>, { controller: AbortController; seen: Set<string>; visible: boolean }>()

  function close(page: ListPage<T>) {
    active.get(page)?.controller.abort()
    active.delete(page)
  }

  async function load(page: ListPage<T>, refresh = false) {
    const current = active.get(page)
    if (!current || page.data.loading || page.data.saving) return
    const { signal } = current.controller
    const rt = getRuntime()
    let cursor = refresh ? '' : page.data.next
    page.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading') await rt.session.reload()
      if (signal.aborted) return
      const scope = rt.getScopeSignal()
      const t = pageLocaleData().t
      if (!cursor && !refresh) {
        const reset = () => {
          close(page)
          page.setData({ ...empty<T>(), error: pageLocaleData().t.app.scopeChanged })
        }
        scope.addEventListener('abort', reset, { once: true })
        signal.addEventListener('abort', () => scope.removeEventListener('abort', reset), { once: true })
      }
      const status = await rt.ensureCapabilities()
      if (signal.aborted) return
      if (status === 'error' || !rt.hasCapability(options.capability) || rt.session.state.state !== 'member') {
        const error = status === 'error' ? t.app.unavailable
          : !rt.hasCapability(options.capability) ? t.app.moduleDisabled : t.app.loginRequired
        page.setData({ ...empty<T>(), error })
        return
      }
      // Revisit only the pages the user reached. Fresh SDK queries resolve from L1.
      const seen = refresh ? new Set<string>() : current.seen
      const depth = refresh ? current.seen.size : seen.size + 1
      const rows = new Map((refresh ? [] : page.data.items).map(item => [item.id, item]))
      do {
        const result = await options.read(rt, cursor, signal, page.data.listTarget)
        if (signal.aborted) return
        seen.add(cursor)
        for (const item of result.items) rows.set(item.id, item)
        cursor = result.next && !seen.has(result.next) ? result.next : ''
      } while (cursor && seen.size < depth)
      current.seen = seen
      page.setData({ items: [...rows.values()], next: cursor })
    } catch (error) {
      if (signal.aborted) return
      const denied = error instanceof ApiError && error.denied
      page.setData({ ...(denied ? empty<T>() : {}), error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) page.setData({ loading: false })
    }
  }

  function localize(page: ListPage<T>) {
    const loc = pageLocaleData()
    wx.setNavigationBarTitle({ title: options.title(loc.t) })
    const format = options.localize
    page.setData({ ...loc, ...(format ? { items: page.data.items.map(row => format(row, loc.t)) } : {}) })
  }

  function start(page: ListPage<T>) {
    close(page)
    const controller = new RequestController()
    active.set(page, { controller, seen: new Set(), visible: true })
    const loc = pageLocaleData()
    page.setData({ ...loc, ...empty<T>() })
    wx.setNavigationBarTitle({ title: options.title(loc.t) })
    const off = onLocaleReady(() => {
      if (active.get(page)?.visible) localize(page)
    })
    controller.signal.addEventListener('abort', off, { once: true })
    return load(page)
  }

  function more(this: ListPage<T>) {
    if (this.data.next && !this.data.error) return load(this)
  }

  return {
    data: { ...pageLocaleData(), ...empty<T>(), listTarget: '' },
    onLoad(this: ListPage<T>, query: Record<string, string | undefined>) {
      this.setData({ listTarget: safeDecodeURIComponent(query.id) })
    },
    onShow(this: ListPage<T>) {
      const current = active.get(this)
      if (!current) return start(this)
      current.visible = true
      localize(this)
      if (!current.seen.size && !this.data.loading) return start(this)
      if (!this.data.error) return load(this, true)
    },
    onHide(this: ListPage<T>) {
      const current = active.get(this)
      if (current) current.visible = false
    },
    listSignal(this: ListPage<T>) { return active.get(this)?.controller.signal },
    listVisible(this: ListPage<T>) { return !!active.get(this)?.visible },
    onUnload(this: ListPage<T>) { close(this) },
    onLoadMore: more,
    onReachBottom: more,
    onRetry(this: ListPage<T>) {
      if (this.data.loading || this.data.saving) return
      return this.data.next ? load(this) : start(this)
    },
  }
}

/** Review and favorite cards link to the subject of the entry. */
export function openPersonalTarget(event: WechatMiniprogram.TouchEvent) {
  const { kind, id, root } = event.currentTarget.dataset
  if (kind === 'reply' && typeof root === 'string' && root) {
    return wx.navigateTo({ url: '/packages/academic/review/index?id=' + encodeURIComponent(root) })
  }
  if (typeof id !== 'string' || !id) return
  const target = encodeURIComponent(id)
  switch (kind) {
    case 'course':
      return wx.navigateTo({ url: `/packages/academic/course/index?id=${target}` })
    case 'mentor':
    case 'teacher':
      return wx.navigateTo({ url: `/packages/academic/teacher/index?id=${target}` })
    case 'resource':
      return wx.navigateTo({ url: `/packages/resources/detail/index?id=${target}` })
  }
}
