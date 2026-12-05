import { feature } from '@stuhelper/sdk/capabilities'
import type { NotificationItem } from '@stuhelper/sdk/notifications'
import { pageLocaleData } from '../../i18n/index'
import type { ChatGroup } from '../../services/community'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    showSearch: false,
    query: '',
    groups: [] as ChatGroup[],
    notifyUnread: 0,
    latestSysText: '暂无新系统通知',
    latestSysTime: '今天',
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
    void this.refresh()
  },

  async refresh() {
    const rt = getRuntime()
    const q = this.data.query.trim().toLowerCase()
    const allGroups = rt.community.listGroups()
    const groups = (q
      ? allGroups.filter((g) => g.name.toLowerCase().includes(q) || g.lastText.toLowerCase().includes(q))
      : allGroups
    ).map((g) => ({ ...g }))

    let notifications: NotificationItem[] = []
    if (rt.session.state.state === 'member' && rt.capabilities.has(feature.notifications)) {
      const page = await rt.notifications.list().catch(() => ({ items: [] as NotificationItem[], next: '' }))
      notifications = page.items
    }
    const notifyUnread = notifications.filter((n) => !n.read).length
    const latest = notifications[0]
    this.setData({
      groups,
      notifyUnread,
      latestSysText: latest ? latest.title_key : '学生资格核验、审核与安全通知',
      latestSysTime: latest ? latest.created_at : '今天',
    })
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
    void this.refresh()
  },

  onOpenGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/community/chat/index?id=${encodeURIComponent(id)}` })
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
    const rt = getRuntime()
    for (const g of rt.community.listGroups()) rt.community.markGroupRead(g.id)
    await rt.notifications.readAll().catch(() => {})
    wx.showToast({ title: '已全部标为已读', icon: 'none' })
    void this.refresh()
  },

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
