import type { NotificationItem } from '@stuhelper/sdk/notifications'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    items: [] as NotificationItem[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.account.notifications })
    void this.loadList()
  },

  async loadList() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.notifications.list()
      this.setData({ items: page.items })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  async onMarkRead(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    try {
      await getRuntime().notifications.read(id)
      this.setData({
        items: this.data.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
      })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  async onMarkAllRead() {
    try {
      await getRuntime().notifications.readAll()
      this.setData({
        items: this.data.items.map((item) => ({ ...item, read: true })),
      })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
