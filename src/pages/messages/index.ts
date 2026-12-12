import { feature } from '@stuhelper/sdk/capabilities'
import type { NotificationItem } from '@stuhelper/sdk/notifications'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { onLocaleReady, pageLocaleData } from '../../i18n/index'
import { formatGuardErrorMessage, hasActiveGuardChallenge } from '../../services/guard'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { normalizeNotification } from '../../services/mappers'
import { getRuntime } from '../../services/runtime'

let messagesReqSeq = 0
let messagesController: AbortController | undefined
let messagesSuspendedByGuard = false
let messagesUnsubLocale: (() => void) | undefined
let messagesQueryTimer: ReturnType<typeof setTimeout> | undefined
let markingAllRead = false

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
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
    messagesUnsubLocale?.()
    messagesUnsubLocale = onLocaleReady(() => {
      const updated = pageLocaleData()
      this.setData({ ...updated })
      const tb = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
      tb?.syncLocale?.(2)
      void this.refresh()
    })
    if (messagesSuspendedByGuard && messagesController) {
      messagesSuspendedByGuard = false
      return
    }
    void this.refresh()
  },

  onHide() {
    messagesUnsubLocale?.()
    messagesUnsubLocale = undefined
    if (messagesQueryTimer) {
      clearTimeout(messagesQueryTimer)
      messagesQueryTimer = undefined
    }
    if (hasActiveGuardChallenge()) {
      messagesSuspendedByGuard = true
      return
    }
    messagesSuspendedByGuard = false
    messagesController?.abort()
    messagesController = undefined
  },

  onUnload() {
    messagesUnsubLocale?.()
    messagesUnsubLocale = undefined
    if (messagesQueryTimer) {
      clearTimeout(messagesQueryTimer)
      messagesQueryTimer = undefined
    }
    messagesSuspendedByGuard = false
    messagesController?.abort()
    messagesController = undefined
  },

  async refresh() {
    const rt = getRuntime()
    messagesController?.abort()
    const controller = new AbortController()
    messagesController = controller
    const reqId = ++messagesReqSeq
    if (rt.session.state.state === 'loading') await rt.session.reload()
    if (controller.signal.aborted || reqId !== messagesReqSeq) return
    const startEpoch = rt.getScopeEpoch()

    await rt.ensureCapabilities()
    if (controller.signal.aborted || reqId !== messagesReqSeq || rt.getScopeEpoch() !== startEpoch) return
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
          controller.signal,
        ),
        rt.getUnreadSummary(controller.signal),
      ])
      if (controller.signal.aborted || reqId !== messagesReqSeq || rt.getScopeEpoch() !== startEpoch) return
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

    if (messagesController === controller) messagesController = undefined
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
    if (messagesQueryTimer) clearTimeout(messagesQueryTimer)
    messagesQueryTimer = setTimeout(() => {
      messagesQueryTimer = undefined
      void this.refresh()
    }, 280)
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
    if (markingAllRead) return
    const rt = getRuntime()
    if (rt.session.state.state !== 'member' || !rt.hasCapability(feature.notifications)) {
      return
    }
    markingAllRead = true
    const startEpoch = rt.getScopeEpoch()
    try {
      await rt.markAllNotificationsRead()
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: this.data.t.messages.markedAllRead, icon: 'none' })
      void this.refresh()
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      markingAllRead = false
    }
  },

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
