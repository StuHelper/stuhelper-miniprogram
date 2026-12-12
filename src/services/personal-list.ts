import { ApiError } from '@stuhelper/sdk/errors'
import { onLocaleReady, pageLocaleData, type Messages } from '../i18n/index'
import { formatGuardErrorMessage, hasActiveGuardChallenge } from './guard'
import { getRuntime, type Runtime } from './runtime'

interface ListState<T> {
  items: T[]
  next: string
  loading: boolean
  saving: boolean
  error: string
}

interface ListPage<T> {
  data: ListState<T>
  setData(patch: Partial<ListState<T> & ReturnType<typeof pageLocaleData>>): void
}

interface PersonalList<T> {
  capability: string
  title: (messages: Messages) => string
  read: (rt: Runtime, cursor: string, signal: AbortSignal) => Promise<{ items: T[]; next?: string }>
}

function empty<T>(): ListState<T> {
  return { items: [], next: '', error: '', loading: false, saving: false }
}

/** The same page can be opened twice in the navigation stack. Each instance owns its cursor history. */
export function personalList<T extends { id: string }>(options: PersonalList<T>) {
  const active = new WeakMap<ListPage<T>, { controller: AbortController; seen: Set<string> }>()

  function close(page: ListPage<T>) {
    active.get(page)?.controller.abort()
    active.delete(page)
  }

  async function load(page: ListPage<T>) {
    const current = active.get(page)
    if (!current || page.data.loading || page.data.saving) return
    const { signal } = current.controller
    const rt = getRuntime()
    const cursor = page.data.next
    page.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading') await rt.session.reload()
      if (signal.aborted) return
      const scope = rt.getScopeSignal()
      const t = pageLocaleData().t
      if (!cursor) {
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
      const result = await options.read(rt, cursor, signal)
      if (signal.aborted) return
      const { seen } = current
      seen.add(cursor)
      const rows = new Map(page.data.items.map(item => [item.id, item]))
      for (const item of result.items) rows.set(item.id, item)
      page.setData({ items: [...rows.values()], next: result.next && !seen.has(result.next) ? result.next : '' })
    } catch (error) {
      if (signal.aborted) return
      const denied = error instanceof ApiError && error.denied
      page.setData({ ...(denied ? empty<T>() : {}), error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) page.setData({ loading: false })
    }
  }

  function start(page: ListPage<T>) {
    close(page)
    const controller = new AbortController()
    active.set(page, { controller, seen: new Set() })
    const loc = pageLocaleData()
    page.setData({ ...loc, ...empty<T>() })
    wx.setNavigationBarTitle({ title: options.title(loc.t) })
    const off = onLocaleReady(() => { void start(page) })
    controller.signal.addEventListener('abort', off, { once: true })
    return load(page)
  }

  function more(this: ListPage<T>) {
    if (this.data.next && !this.data.error) return load(this)
  }

  return {
    data: { ...pageLocaleData(), ...empty<T>() },
    onShow(this: ListPage<T>) {
      if (!active.has(this)) return start(this)
    },
    onHide(this: ListPage<T>) {
      if (!hasActiveGuardChallenge()) {
        close(this)
        this.setData(empty<T>())
      }
    },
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
  const { kind, id } = event.currentTarget.dataset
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
