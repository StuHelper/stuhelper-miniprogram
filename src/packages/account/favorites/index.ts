import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    items: [] as Favorite[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.account.favorites })
    void this.loadItems()
  },

  async loadItems() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.favorites.items({ limit: 50 })
      this.setData({ items: page.items })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  onOpen(e: WechatMiniprogram.TouchEvent) {
    const kind = e.currentTarget.dataset.kind as string | undefined
    const target = e.currentTarget.dataset.target as string | undefined
    if (!target) return
    if (kind === 'course') {
      wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(target)}` })
    } else if (kind === 'teacher') {
      wx.navigateTo({ url: `/packages/academic/teacher/index?id=${encodeURIComponent(target)}` })
    } else if (kind === 'resource') {
      wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(target)}` })
    }
  },

  async onRemove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    const revision = Number(e.currentTarget.dataset.rev)
    if (!id) return
    try {
      await getRuntime().favorites.remove(id, { revision }, createIdempotencyKey())
      this.setData({ items: this.data.items.filter((item) => item.id !== id) })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
