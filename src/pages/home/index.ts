import { extClassOf } from '../../services/resource-view'
import { registerPage, beginRead, pageAction, isVisible } from '../../services/page'
import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import { isCommunityFeedEnabled } from '../../services/community'
import { recordRateLimitOrFormatError } from '../../services/guard'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import {
  normalizeDirectoryItem,
  normalizeNextClassDay,
  type NormalizedDirectoryEntry,
  type NormalizedNextLesson,
} from '../../services/mappers'
import { getRuntime } from '../../services/runtime'

interface ResourcePreviewRow {
  id: string
  title: string
  ext: string
  extClass: string
  meta: string
}


function toResourceRow(item: ResourceItem, locale: string, downloadsSuffix: string): ResourcePreviewRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const dl = typeof item.download_count === 'number' ? `${item.download_count} ${downloadsSuffix}` : ''
  return {
    id: item.id,
    title: cur?.metadata.title || item.id,
    ext,
    extClass: extClassOf(ext),
    meta: [cat, size, dl].filter(Boolean).join(' · '),
  }
}

interface HomeCards {
  hotItems: unknown[]
  nextDay: unknown
  resources: ResourceItem[]
}
const cards = new WeakMap<object, HomeCards>()

registerPage({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    topTab: 'campus' as 'following' | 'campus',
    showDrawer: false,
    sessionState: 'loading',
    catalogEnabled: false,
    scheduleEnabled: false,
    resourcesEnabled: false,
    favoritesEnabled: false,
    verificationEnabled: false,
    communityEnabled: false,
    rateLimitSeconds: 0,
    rateLimitText: '',
    error: '',
    nextClassDate: '',
    nextClasses: [] as NormalizedNextLesson[],
    latestResources: [] as ResourcePreviewRow[],
    hotCourses: [] as NormalizedDirectoryEntry[],
  },

  onScopeReset() {
    cards.delete(this)
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics(), showDrawer: false })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void; setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(false)
    tabBar?.syncLocale?.(0)
    void this.refresh()
  },

  onLocaleChange() {
    const raw = cards.get(this)
    if (raw) this.renderCards(raw)
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(0)
  },

  renderCards(raw: HomeCards) {
    const { t, locale } = pageLocaleData()
    const next = normalizeNextClassDay(raw.nextDay, t)
    this.setData({
      hotCourses: raw.hotItems.map(item => normalizeDirectoryItem(item, 'course', t)).filter(item => item.id),
      nextClassDate: next.date,
      nextClasses: next.items.slice(0, 3),
      latestResources: raw.resources.map(item => toResourceRow(item, locale, t.resources.downloads)),
    })
  },

  onHide() {
    if (this.data.showDrawer) this.onToggleDrawer()
  },

  async refresh() {
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      const current = pageAction(this, false)
      await rt.session.reload()
      if (!current() || !isVisible(this)) return
    }
    const signal = beginRead(this)
    const startEpoch = rt.getScopeEpoch()
    const capStatus = await rt.ensureCapabilities()
    if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return

    const snap = rt.session.state
    const scope = rt.scope()
    const loc = pageLocaleData()
    const catalogEnabled = rt.hasCapability('catalog.directory')
    const scheduleEnabled = rt.hasCapability('catalog.enrollments')
    const resourcesEnabled = rt.hasCapability(feature.resources)
    const favoritesEnabled = rt.hasCapability(feature.favorites)
    const verificationEnabled = rt.hasCapability('verification.read')
    const communityEnabled = isCommunityFeedEnabled(rt.capabilities)

    if (capStatus === 'error') {
      cards.delete(this)
      this.setData({
        sessionState: snap.state,
        catalogEnabled: false,
        scheduleEnabled: false,
        resourcesEnabled: false,
        favoritesEnabled: false,
        verificationEnabled: false,
        communityEnabled: false,
        hotCourses: [],
        nextClassDate: '',
        nextClasses: [],
        latestResources: [],
        error: loc.t.app.unavailable,
      })
      return
    }

    this.setData({
      sessionState: snap.state,
      catalogEnabled,
      scheduleEnabled,
      resourcesEnabled,
      favoritesEnabled,
      verificationEnabled,
      communityEnabled,
      error: '',
    })

    if (snap.state === 'member' && rt.hasCapability(feature.notifications)) {
      void rt.getUnreadSummary(signal).then(() => {
        if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
        const tabBar = this.getTabBar?.() as { syncLocale?: () => void } | undefined
        tabBar?.syncLocale?.()
      }).catch(() => { /* Keep the previous badge when this optional read fails. */ })
    }

    const schoolId = rt.getSchoolId() ?? undefined
    const [hot, nextDay, resPage] = await Promise.allSettled([
      catalogEnabled
        ? rt.fetchScoped(
            queryKeys.catalog.directory(scope, { kind: 'course', sort: 'hot', limit: 5, school_id: schoolId }),
            (signal) => rt.academic.directory({ kind: 'course', sort: 'hot', limit: 5, school_id: schoolId }, signal),
            staleTimes.directory,
            signal,
          )
        : Promise.resolve({ items: [] as unknown[] }),
      snap.state === 'member' && scheduleEnabled
        ? rt.fetchScoped(
            queryKeys.catalog.schedule(scope, { view: 'next-day' }),
            (signal) => rt.academic.nextClassDay(signal),
            staleTimes.feed,
            signal,
          )
        : Promise.resolve({ state: 'empty', date: null, items: [] }),
      resourcesEnabled
        ? rt.fetchScoped(
            queryKeys.resources.list(scope, { limit: 4, school_id: schoolId }),
            (signal) => rt.resources.list({ limit: 4, school_id: schoolId }, signal),
            staleTimes.feed,
            signal,
          )
        : Promise.resolve({ items: [] as ResourceItem[], total: 0, next_cursor: '' }),
    ])

    if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return

    let error = ''
    for (const branch of [hot, resPage, nextDay]) {
      if (branch.status === 'rejected') {
        const msg = recordRateLimitOrFormatError(branch.reason, rt.rateLimit)
        if (msg && !error) error = msg
      }
    }

    const raw = {
      hotItems: hot.status === 'fulfilled' ? hot.value.items : [],
      nextDay: nextDay.status === 'fulfilled' ? nextDay.value : null,
      resources: resPage.status === 'fulfilled' ? resPage.value.items : [],
    }
    cards.set(this, raw)
    this.setData({ error })
    this.renderCards(raw)
  },

  onSwitchTopTab(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.tab as 'following' | 'campus' | undefined
    if (!next || next === this.data.topTab) return
    this.setData({ topTab: next })
  },

  onToggleSearch() {
    wx.navigateTo({ url: '/packages/community/search/index' })
  },

  onToggleDrawer() {
    const next = !this.data.showDrawer
    this.setData({ showDrawer: next })
    const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(next)
  },

  onOpenCourses() {
    wx.setStorageSync('stuhelper.dir_tab', 'course')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenResources() {
    this.setData({ showDrawer: false })
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenSchedule() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenFavorites() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenVerification() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenCommunityFeed() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/community/feed/index' })
  },

  onOpenBoyaFeed() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/community/feed/index?zone=mutual_aid' })
  },

  onOpenConsent() {
    wx.navigateTo({ url: '/pages/auth/consent/index' })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenResourceDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  async onPullDownRefresh() {
    if (this.data.rateLimitSeconds === 0) {
      await this.refresh()
    }
    wx.stopPullDownRefresh()
  },
}, { cooldown: true })
