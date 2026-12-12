import { registerPage, beginRead, stopRead } from '../../../services/page'
import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { formatBytes, localCategoryName } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { normalizeDirectoryItem, type NormalizedDirectoryEntry } from '../../../services/mappers'
import { getRuntime } from '../../../services/runtime'
import { SEARCH_HISTORY_ENABLED_KEY, SEARCH_HISTORY_KEY } from '../../../services/storage'

function readHistory(): string[] {
  const rt = getRuntime()
  if (rt.storage.get(SEARCH_HISTORY_ENABLED_KEY) === '0') return []
  try {
    const raw = rt.storage.get(SEARCH_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeHistory(items: string[]) {
  const rt = getRuntime()
  if (rt.storage.get(SEARCH_HISTORY_ENABLED_KEY) === '0') return
  rt.storage.set(SEARCH_HISTORY_KEY, JSON.stringify(items))
}

registerPage({
  data: {
    ...pageLocaleData(),
    query: '',
    searched: false,
    loading: false,
    emptyText: '',
    error: '',
    history: [] as string[],
    courses: [] as NormalizedDirectoryEntry[],
    resources: [] as Array<{ id: string; title: string; meta: string }>,
  },

  onLoad() {
    this.setData({ history: readHistory() })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({ ...loc, history: readHistory() })
  },

  onLocaleChange() {
    if (this.data.searched) void this.runSearch(this.data.query.trim())
  },

  onHide() {
    if (this.data.loading) this.setData({ loading: false, searched: false })
  },

  onInput(e: WechatMiniprogram.Input) {
    const query = e.detail.value
    stopRead(this)
    this.setData({ query, searched: false, loading: false, error: '', courses: [], resources: [] })
  },

  onClear() {
    stopRead(this)
    this.setData({ query: '', searched: false, loading: false, error: '', courses: [], resources: [] })
  },

  onPickKeyword(e: WechatMiniprogram.TouchEvent) {
    const q = e.currentTarget.dataset.q as string | undefined
    if (!q) return
    this.setData({ query: q })
    void this.runSearch(q)
  },

  onSearch() {
    const q = this.data.query.trim()
    if (!q) {
      this.onClear()
      return
    }
    void this.runSearch(q)
  },

  async runSearch(q: string) {
    const signal = beginRead(this)
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    const historyEnabled = rt.storage.get(SEARCH_HISTORY_ENABLED_KEY) !== '0'
    const nextHist = historyEnabled
      ? [q, ...this.data.history.filter((h) => h !== q)].slice(0, 8)
      : []

    this.setData({
      history: nextHist,
      searched: true,
      loading: true,
      error: '',
      courses: [],
      resources: [],
      emptyText: this.data.t.search.noResults.replace('{query}', q),
    })
    if (historyEnabled) writeHistory(nextHist)

    if (rt.session.state.state === 'loading') await rt.session.reload()
    if (signal.aborted) return
    const status = await rt.ensureCapabilities()
    if (signal.aborted || startEpoch !== rt.getScopeEpoch()) return

    if (status === 'error' || (!rt.hasCapability('catalog.directory') && !rt.hasCapability(feature.resources))) {
      this.setData({ loading: false, error: status === 'error' ? this.data.t.app.unavailable : this.data.t.app.moduleDisabled })
      return
    }
    const scope = rt.scope()
    const schoolId = rt.getSchoolId() ?? undefined
    const [courseRes, fileRes] = await Promise.allSettled([
      rt.hasCapability('catalog.directory')
        ? rt.fetchScoped(
            queryKeys.catalog.directory(scope, { kind: 'course', q, limit: 10, school_id: schoolId }),
            (signal) => rt.academic.directory({ kind: 'course', q, limit: 10, school_id: schoolId }, signal),
            staleTimes.directory,
            signal,
          )
        : Promise.resolve({ items: [] as unknown[] }),
      rt.hasCapability(feature.resources)
        ? rt.fetchScoped(
            queryKeys.resources.list(scope, { query: q, limit: 10, school_id: schoolId }),
            (signal) => rt.resources.list({ query: q, limit: 10, school_id: schoolId }, signal),
            staleTimes.feed,
            signal,
          )
        : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
    ])

    if (signal.aborted || startEpoch !== rt.getScopeEpoch()) return

    let error = ''
    if (courseRes.status === 'rejected') error = formatGuardErrorMessage(courseRes.reason, rt.rateLimit)
    else if (fileRes.status === 'rejected') error = formatGuardErrorMessage(fileRes.reason, rt.rateLimit)

    const courses = courseRes.status === 'fulfilled'
      ? courseRes.value.items.map((item) => normalizeDirectoryItem(item, 'course', this.data.t))
      : []
    const resources = fileRes.status === 'fulfilled'
      ? fileRes.value.items.map((r) => ({
          id: r.id,
          title: r.current?.metadata.title || r.id,
          meta: [
            localCategoryName(r.current?.category?.names, this.data.locale),
            formatBytes(r.current?.file?.size),
          ].filter(Boolean).join(' · '),
        }))
      : []
    this.setData({ courses, resources, error, loading: false })
  },

  onClearHistory() {
    this.setData({ history: [] })
    getRuntime().storage.remove(SEARCH_HISTORY_KEY)
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenResource(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },
}, { title: t => t.common.search })
