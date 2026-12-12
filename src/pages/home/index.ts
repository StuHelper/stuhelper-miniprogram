import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { onLocaleReady, pageLocaleData } from '../../i18n/index'
import { isCommunityFeedEnabled } from '../../services/community'
import { bindRateLimitCountdown, hasActiveGuardChallenge, recordRateLimitOrFormatError } from '../../services/guard'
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

function extClassOf(ext: string): string {
  const low = ext.toLowerCase()
  if (low === 'pdf') return 'file-pdf'
  if (low === 'ppt' || low === 'pptx') return 'file-pptx'
  if (low === 'zip' || low === 'rar' || low === '7z') return 'file-zip'
  if (low === 'doc' || low === 'docx') return 'file-docx'
  return 'file-other'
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

let homeReqSeq = 0
let homeController: AbortController | undefined
let homeSuspendedByGuard = false
let stopHomeCooldown: (() => void) | undefined
let stopHomeLocale: (() => void) | undefined
let rawHotItems: unknown[] = []
let rawNextDay: unknown = null
let rawResources: ResourceItem[] = []
let homeRenderedEpoch: number | null = null
let homeRenderedPrincipal: string | null = null

Page({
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

  clearStaleScopeData() {
    const rt = getRuntime()
    const epoch = rt.getScopeEpoch()
    const principal = rt.scope().principalId ?? null
    if (homeRenderedEpoch !== null && (homeRenderedEpoch !== epoch || homeRenderedPrincipal !== principal)) {
      rawHotItems = []
      rawNextDay = null
      rawResources = []
      this.setData({
        nextClassDate: '',
        nextClasses: [],
        hotCourses: [],
        latestResources: [],
        error: '',
      })
    }
    homeRenderedEpoch = epoch
    homeRenderedPrincipal = principal
  },

  onShow() {
    this.clearStaleScopeData()
    this.setData({ ...pageLocaleData(), ...getNavMetrics(), showDrawer: false })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void; setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(false)
    tabBar?.syncLocale?.(0)
    stopHomeLocale?.()
    stopHomeLocale = onLocaleReady(() => {
      const fresh = pageLocaleData()
      const sec = this.data.rateLimitSeconds
      const hotCourses = rawHotItems
        .slice(0, 5)
        .map((item) => normalizeDirectoryItem(item, 'course', fresh.t))
        .filter((c) => Boolean(c.id))
      const normalizedNext = rawNextDay
        ? normalizeNextClassDay(rawNextDay, fresh.t)
        : { state: 'empty' as const, date: '', items: [] }
      const latestResources = rawResources
        .slice(0, 4)
        .map((item) => toResourceRow(item, fresh.locale, fresh.t.resources.downloads))
      this.setData({
        ...fresh,
        hotCourses,
        nextClassDate: normalizedNext.date,
        nextClasses: normalizedNext.items.slice(0, 3),
        latestResources,
        rateLimitText: sec > 0 ? fresh.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
      tabBar?.syncLocale?.(0)
    })
    stopHomeCooldown?.()
    stopHomeCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (state) => {
      const sec = state.retryAfterSeconds
      this.setData({
        rateLimitSeconds: sec,
        rateLimitText: sec > 0 ? this.data.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
    })
    if (homeSuspendedByGuard && homeController) {
      homeSuspendedByGuard = false
      return
    }
    void this.refresh()
  },

  onHide() {
    stopHomeLocale?.()
    stopHomeLocale = undefined
    stopHomeCooldown?.()
    stopHomeCooldown = undefined
    if (this.data.showDrawer) {
      this.setData({ showDrawer: false })
      const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
      tabBar?.setHidden?.(false)
    }
    if (hasActiveGuardChallenge()) {
      homeSuspendedByGuard = true
      return
    }
    homeSuspendedByGuard = false
    homeController?.abort()
    homeController = undefined
  },

  onUnload() {
    homeSuspendedByGuard = false
    homeController?.abort()
    homeController = undefined
    rawHotItems = []
    rawNextDay = null
    rawResources = []
    homeRenderedEpoch = null
    homeRenderedPrincipal = null
    stopHomeLocale?.()
    stopHomeLocale = undefined
    stopHomeCooldown?.()
    stopHomeCooldown = undefined
  },

  async refresh() {
    const rt = getRuntime()
    this.clearStaleScopeData()
    homeController?.abort()
    const controller = new AbortController()
    homeController = controller
    const reqId = ++homeReqSeq

    // Complete session & initial school hydration BEFORE capturing scopeEpoch for page reads.
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (reqId !== homeReqSeq) return
    this.clearStaleScopeData()

    const startEpoch = rt.getScopeEpoch()
    const capStatus = await rt.ensureCapabilities()
    if (reqId !== homeReqSeq || rt.getScopeEpoch() !== startEpoch) return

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
      rawHotItems = []
      rawNextDay = null
      rawResources = []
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
      void rt.getUnreadSummary(controller.signal).then(() => {
        if (reqId !== homeReqSeq || rt.getScopeEpoch() !== startEpoch) return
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
            controller.signal,
          )
        : Promise.resolve({ items: [] as unknown[] }),
      snap.state === 'member' && scheduleEnabled
        ? rt.fetchScoped(
            queryKeys.catalog.schedule(scope, { view: 'next-day' }),
            (signal) => rt.academic.nextClassDay(signal),
            staleTimes.feed,
            controller.signal,
          )
        : Promise.resolve({ state: 'empty', date: null, items: [] }),
      resourcesEnabled
        ? rt.fetchScoped(
            queryKeys.resources.list(scope, { limit: 4, school_id: schoolId }),
            (signal) => rt.resources.list({ limit: 4, school_id: schoolId }, signal),
            staleTimes.feed,
            controller.signal,
          )
        : Promise.resolve({ items: [] as ResourceItem[], total: 0, next_cursor: '' }),
    ])

    if (reqId !== homeReqSeq || rt.getScopeEpoch() !== startEpoch) return

    const freshLoc = pageLocaleData()
    let error = ''
    for (const branch of [hot, resPage, nextDay]) {
      if (branch.status === 'rejected') {
        const msg = recordRateLimitOrFormatError(branch.reason, rt.rateLimit)
        if (msg && !error) error = msg
      }
    }

    rawHotItems = hot.status === 'fulfilled' ? hot.value.items : []
    rawNextDay = nextDay.status === 'fulfilled' ? nextDay.value : null
    rawResources = resPage.status === 'fulfilled' ? resPage.value.items : []

    const hotCourses = rawHotItems
      .slice(0, 5)
      .map((item) => normalizeDirectoryItem(item, 'course', freshLoc.t))
      .filter((c) => Boolean(c.id))
    const normalizedNext = rawNextDay
      ? normalizeNextClassDay(rawNextDay, freshLoc.t)
      : { state: 'empty' as const, date: '', items: [] }
    const latestResources = rawResources
      .slice(0, 4)
      .map((item) => toResourceRow(item, freshLoc.locale, freshLoc.t.resources.downloads))

    this.setData({
      hotCourses,
      nextClassDate: normalizedNext.date,
      nextClasses: normalizedNext.items.slice(0, 3),
      latestResources,
      error,
    })
    if (homeController === controller) homeController = undefined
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
})
