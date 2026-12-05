import { feature } from '@stuhelper/sdk/capabilities'
import type { NotificationItem } from '@stuhelper/sdk/notifications'
import { pageLocaleData } from '../../i18n/index'
import type { ChatGroup } from '../../services/community'
import { getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    ...getNavMetrics(),
    tab: 'groups' as 'groups' | 'notifications',
    groups: [] as ChatGroup[],
    notifications: [] as NotificationItem[],
    chatUnread: 0,
    notifyUnread: 0,
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
    void this.refresh()
  },

  async refresh() {
    const rt = getRuntime()
    const groups = rt.community.listGroups().map((g) => ({ ...g }))
    const chatUnread = rt.community.totalChatUnread()
    let notifications: NotificationItem[] = []
    let notifyUnread = 0
    if (rt.session.state.state === 'member' && rt.capabilities.has(feature.notifications)) {
      const page = await rt.notifications.list().catch(() => ({ items: [] as NotificationItem[], next: '' }))
      notifications = page.items
      notifyUnread = notifications.filter((n) => !n.read).length
    }
    this.setData({ groups, chatUnread, notifications, notifyUnread })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(3)
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.tab as 'groups' | 'notifications' | undefined
    if (!next || next === this.data.tab) return
    this.setData({ tab: next })
  },

  onOpenGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/community/chat/index?id=${encodeURIComponent(id)}` })
  },

  async onMarkRead(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    await getRuntime().notifications.read(id).catch(() => {})
    void this.refresh()
  },

  async onMarkAllRead() {
    await getRuntime().notifications.readAll().catch(() => {})
    void this.refresh()
  },

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
