import type { DirectoryKind, DirectorySort } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { localCategoryName, type ResourceCategory, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import { recordRateLimitOrFormatError } from '../../services/guard'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { registerPage, beginRead } from '../../services/page'
import { getRuntime } from '../../services/runtime'
import { mapCourse, mapResource, mapTeacher, type CourseViewItem, type TeacherViewItem, type ResourceRow } from './rows'

type StudyTab = DirectoryKind | 'resource'

interface DirectoryState {
  tab?: StudyTab
  query?: string
  entries: unknown[]
  resources: ResourceItem[]
  categories: ResourceCategory[]
  cursor: string
  seen: Set<string>
}

const directories = new WeakMap<object, DirectoryState>()

function stateOf(page: object): DirectoryState {
  let state = directories.get(page)
  if (!state) {
    state = { entries: [], resources: [], categories: [], cursor: '', seen: new Set() }
    directories.set(page, state)
  }
  return state
}

registerPage({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    tab: 'course' as StudyTab,
    query: '',
    sort: 'hot' as DirectorySort,
    sorts: [] as Array<{ id: DirectorySort; label: string }>,
    categories: [] as Array<{ id: string; label: string }>,
    selectedCategory: '',
    courses: [] as CourseViewItem[],
    teachers: [] as TeacherViewItem[],
    resources: [] as ResourceRow[],
    rateLimitSeconds: 0,
    rateLimitText: '',
    loading: false,
    error: '',
  },

  onShow() {
    const pending = wx.getStorageSync('stuhelper.dir_tab')
    if (pending === 'course' || pending === 'teacher' || pending === 'resource') {
      wx.removeStorageSync('stuhelper.dir_tab')
      this.setData({ tab: pending })
    }
    this.setData(getNavMetrics())
    this.onLocaleChange()
    if (stateOf(this).tab !== this.data.tab || this.data.error) void this.load()
  },

  onScopeReset() {
    directories.delete(this)
  },

  onLocaleChange() {
    const { t, locale, rtl } = pageLocaleData()
    const state = stateOf(this)
    const sec = this.data.rateLimitSeconds
    this.setData({
      t, locale, rtl,
      sorts: [
        { id: 'hot', label: t.directory.sortHot },
        { id: 'recommend', label: t.directory.sortRecommend },
        { id: 'reviews', label: t.directory.sortReviews },
        { id: 'name', label: t.directory.sortName },
      ],
      categories: state.categories.map(c => ({ id: c.id, label: localCategoryName(c.names, locale) })),
      rateLimitText: sec > 0 ? t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
    })
    this.renderRows()
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(1)
  },

  renderRows() {
    const { t, locale } = pageLocaleData()
    const { tab, entries, resources } = stateOf(this)
    this.setData({
      courses: tab === 'course' ? entries.map(row => mapCourse(row, t)).filter(row => row !== null) : [],
      teachers: tab === 'teacher' ? entries.map(row => mapTeacher(row, t)).filter(row => row !== null) : [],
      resources: tab === 'resource' ? resources.map(row => mapResource(row, locale, t)) : [],
    })
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const next = e.currentTarget.dataset.tab as StudyTab | undefined
    if (!next || next === this.data.tab) return
    this.setData({ tab: next, error: '' })
    void this.load()
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
  },

  onClearQuery() {
    if (this.data.rateLimitSeconds > 0) return
    this.setData({ query: '' })
    void this.load()
  },

  onSearchConfirm() {
    if (this.data.rateLimitSeconds > 0) return
    void this.load()
  },

  onSelectSort(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const sort = e.currentTarget.dataset.sort as DirectorySort | undefined
    if (!sort || sort === this.data.sort) return
    this.setData({ sort })
    void this.load()
  },

  onSelectCategory(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const cat = String(e.currentTarget.dataset.cat ?? '')
    if (cat === this.data.selectedCategory) return
    this.setData({ selectedCategory: cat })
    void this.load()
  },

  onReload() {
    if (this.data.rateLimitSeconds > 0) return
    void this.load()
  },

  async load(append = false) {
    const rt = getRuntime()
    const state = stateOf(this)
    const { tab, sort, selectedCategory } = this.data
    const q = append ? state.query : this.data.query.trim() || undefined
    const after = append ? state.cursor : undefined
    const signal = beginRead(this)
    if (!append) {
      state.cursor = ''
      state.seen.clear()
      state.tab = undefined
      state.query = q
      state.entries = []
      state.resources = []
    }
    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading' && rt.tokens.getToken()) await rt.session.reload()
      if (signal.aborted) return
      const status = await rt.ensureCapabilities()
      if (signal.aborted) return
      if (status === 'error' || !rt.hasCapability(tab === 'resource' ? feature.resources : 'catalog.directory')) {
        this.setData({ error: status === 'error' ? this.data.t.app.unavailable : this.data.t.app.moduleDisabled })
        return
      }

      const scope = rt.scope()
      const school_id = rt.getSchoolId() ?? undefined
      let next: string | undefined
      if (tab === 'resource') {
        const query = { category_id: selectedCategory || undefined, query: q, school_id, after, limit: 30 }
        const [categories, page] = await Promise.all([
          state.categories.length ? state.categories : rt.fetchScoped(
            queryKeys.resources.categories(scope),
            request => rt.resources.categories(request),
            staleTimes.dictionaries, signal,
          ).catch(() => []),
          rt.fetchScoped(
            queryKeys.resources.list(scope, query),
            request => rt.resources.list(query, request),
            staleTimes.feed, signal,
          ),
        ])
        if (signal.aborted) return
        state.categories = categories
        state.resources.push(...page.items)
        next = page.next_cursor
      } else {
        const query = { kind: tab, q, sort, school_id, after, limit: 30 }
        const page = await rt.fetchScoped(
          queryKeys.catalog.directory(scope, query),
          request => rt.academic.directory(query, request),
          staleTimes.directory, signal,
        )
        if (signal.aborted) return
        state.entries.push(...page.items)
        next = page.next
      }
      state.tab = tab
      if (after) state.seen.add(after)
      state.cursor = next && !state.seen.has(next) ? next : ''
      this.onLocaleChange()
    } catch (error) {
      if (signal.aborted) return
      const message = recordRateLimitOrFormatError(error, rt.rateLimit)
      if (append && message) wx.showToast({ title: message, icon: 'none' })
      else this.setData({ error: message })
    } finally {
      if (!signal.aborted) this.setData({ loading: false })
    }
  },

  onOpenItem(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const target = this.data.tab === 'teacher'
      ? `/packages/academic/teacher/index?id=${encodeURIComponent(id)}`
      : `/packages/academic/course/index?id=${encodeURIComponent(id)}`
    wx.navigateTo({ url: target })
  },

  onOpenSchedule() {
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenResource(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  onHide() {
    if (this.data.loading) this.setData({ loading: false })
  },

  onReachBottom() {
    if (this.data.loading || !stateOf(this).cursor || this.data.rateLimitSeconds > 0) return
    return this.load(true)
  },

  async onPullDownRefresh() {
    if (this.data.rateLimitSeconds === 0) {
      await this.load()
    }
    wx.stopPullDownRefresh()
  },
}, { cooldown: true })
