import { registerPage, beginRead, pageAction, isVisible } from '../../services/page'
import { feature } from '@stuhelper/sdk/capabilities'
import type { NotificationItem } from '@stuhelper/sdk/notifications'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../i18n/index'
import { formatGuardErrorMessage } from '../../services/guard'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { normalizeNotification } from '../../services/mappers'
import { getRuntime } from '../../services/runtime'

const queryTimers = new WeakMap<object, ReturnType<typeof setTimeout>>()

registerPage({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    markingAllRead: false,
    showSearch: false,
    query: '',
    notifyUnread: null as number | null,
    previewFailed: false,
    favoritesEnabled: false,
    verificationEnabled: false,
    notificationsEnabled: false,
    reviewsEnabled: false,
    latestSysText: '',
    latestSysTime: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({
      ...loc,
      ...getNavMetrics(),
      latestSysText: this.data.latestSysText || loc.t.messages.noNewNotice,
    })
    void this.refresh()
  },

  onLocaleChange() { void this.refresh() },
  onHide() { this.clearQueryTimer() },
  onUnload() { this.clearQueryTimer() },
  onScopeReset() { this.clearQueryTimer() },

  clearQueryTimer() {
    const timer = queryTimers.get(this)
    if (timer) clearTimeout(timer)
    queryTimers.delete(this)
  },

  async refresh() {
    const rt = getRuntime()
    const signal = beginRead(this)
    if (rt.session.state.state === 'loading') await rt.session.reload()
    if (signal.aborted) return
    const startEpoch = rt.getScopeEpoch()

    await rt.ensureCapabilities()
    if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
    const loc = pageLocaleData()
    const favoritesEnabled = rt.hasCapability(feature.favorites)
    const verificationEnabled = rt.hasCapability('verification.read')
    const notificationsEnabled = rt.hasCapability(feature.notifications)
    const reviewsEnabled = rt.hasCapability(feature.reviews)
    let notifications: NotificationItem[] = []

    if (rt.session.state.state === 'member' && notificationsEnabled) {
      const [pageRes, summaryRes] = await Promise.allSettled([
        rt.fetchScoped(
          queryKeys.notifications.list(rt.scope()),
          (signal) => rt.notifications.list(undefined, '', signal),
          staleTimes.realtime,
          signal,
        ),
        rt.getUnreadSummary(signal),
      ])
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      if (pageRes.status === 'fulfilled') notifications = pageRes.value.items
      const normalized = notifications.map((item) => normalizeNotification(item, loc.t))
      const q = this.data.query.trim().toLowerCase()
      const filtered = q
        ? normalized.filter((n) => n.title.toLowerCase().includes(q))
        : normalized
      const latest = filtered[0]
      this.setData({
        favoritesEnabled,
        verificationEnabled,
        notificationsEnabled,
        reviewsEnabled,
        notifyUnread: rt.getUnreadNotifications(),
        previewFailed: pageRes.status === 'rejected' || summaryRes.status === 'rejected',
        latestSysText: latest?.title ?? (pageRes.status === 'rejected' ? '' : q ? loc.t.app.empty : loc.t.messages.noNewNotice),
        latestSysTime: latest?.createdAt ?? '',
      })
    } else {
      this.setData({
        favoritesEnabled,
        verificationEnabled,
        notificationsEnabled,
        reviewsEnabled,
        notifyUnread: 0,
        latestSysText: loc.t.messages.systemDefaultSub,
        latestSysTime: '',
        previewFailed: false,
      })
    }

    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(2)
  },

  onToggleSearch() {
    const next = !this.data.showSearch
    this.setData({ showSearch: next, query: next ? this.data.query : '' })
    if (!next) void this.refresh()
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
    this.clearQueryTimer()
    queryTimers.set(this, setTimeout(() => {
      queryTimers.delete(this)
      void this.refresh()
    }, 280))
  },

  onOpenFavorites() {
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenNotifications() {
    wx.navigateTo({ url: '/packages/account/notifications/index' })
  },

  onOpenMyReviews() {
    wx.navigateTo({ url: '/packages/academic/my-reviews/index' })
  },

  async onMarkAllRead() {
    if (this.data.markingAllRead) return
    const rt = getRuntime()
    if (rt.session.state.state !== 'member' || !rt.hasCapability(feature.notifications)) {
      return
    }
    this.setData({ markingAllRead: true })
    const current = pageAction(this)
    try {
      await rt.markAllNotificationsRead()
      if (!current() || !isVisible(this)) return
      wx.showToast({ title: this.data.t.messages.markedAllRead, icon: 'none' })
      void this.refresh()
    } catch (error) {
      if (!current() || !isVisible(this)) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (current()) this.setData({ markingAllRead: false })
    }
  },

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
