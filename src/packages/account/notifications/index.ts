import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage, hasActiveGuardChallenge } from '../../../services/guard'
import { normalizeNotification, type NormalizedNotification } from '../../../services/mappers'
import { getRuntime } from '../../../services/runtime'

let notifReqSeq = 0
let notifController: AbortController | undefined
let notifSuspendedByGuard = false

Page({
  data: {
    ...pageLocaleData(),
    items: [] as NormalizedNotification[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.account.notifications })
    if (notifSuspendedByGuard && notifController) {
      notifSuspendedByGuard = false
      return
    }
    void this.loadList()
  },

  onHide() {
    if (hasActiveGuardChallenge()) {
      notifSuspendedByGuard = true
      return
    }
    notifSuspendedByGuard = false
    notifController?.abort()
    notifController = undefined
  },

  onUnload() {
    notifSuspendedByGuard = false
    notifController?.abort()
    notifController = undefined
  },

  async loadList() {
    const rt = getRuntime()
    notifController?.abort()
    const controller = new AbortController()
    notifController = controller
    const reqId = ++notifReqSeq
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (reqId !== notifReqSeq) return
    const startEpoch = rt.getScopeEpoch()

    const capStatus = await rt.ensureCapabilities()
    if (reqId !== notifReqSeq || rt.getScopeEpoch() !== startEpoch) return
    const loc = pageLocaleData()
    if (capStatus === 'error') {
      this.setData({ error: loc.t.app.unavailable, items: [] })
      return
    }
    if (!rt.hasCapability(feature.notifications)) {
      this.setData({ error: loc.t.app.moduleDisabled, items: [] })
      return
    }
    if (rt.session.state.state !== 'member') {
      this.setData({ error: loc.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.fetchScoped(
        queryKeys.notifications.list(rt.scope()),
        (signal) => rt.notifications.list(undefined, '', signal),
        staleTimes.realtime,
        controller.signal,
      )
      if (reqId !== notifReqSeq || rt.getScopeEpoch() !== startEpoch) return
      const normalized = page.items.map((item) => normalizeNotification(item, loc.t))
      this.setData({ items: normalized })
    } catch (error) {
      if (reqId !== notifReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit), items: [] })
    } finally {
      if (reqId === notifReqSeq) {
        if (notifController === controller) notifController = undefined
        this.setData({ loading: false })
      }
    }
  },

  async onMarkRead(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    try {
      const summary = await rt.markNotificationRead(id)
      if (rt.getScopeEpoch() !== startEpoch) return
      rt.setUnreadNotifications(summary.count)
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all(rt.scope()) })
      this.setData({
        items: this.data.items.map((item) => (item.id === id ? { ...item, isRead: true } : item)),
      })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },

  async onMarkAllRead() {
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    try {
      const summary = await rt.markAllNotificationsRead()
      if (rt.getScopeEpoch() !== startEpoch) return
      rt.setUnreadNotifications(summary.count)
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all(rt.scope()) })
      this.setData({
        items: this.data.items.map((item) => ({ ...item, isRead: true })),
      })
      wx.showToast({ title: this.data.t.messages.markedAllRead, icon: 'none' })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },
})
