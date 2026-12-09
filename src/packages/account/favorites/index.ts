import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

let favReqSeq = 0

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
    const reqId = ++favReqSeq
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (reqId !== favReqSeq) return
    const startEpoch = rt.getScopeEpoch()

    const capStatus = await rt.ensureCapabilities()
    if (reqId !== favReqSeq || rt.getScopeEpoch() !== startEpoch) return
    const loc = pageLocaleData()
    if (capStatus === 'error') {
      this.setData({ error: loc.t.app.unavailable, items: [] })
      return
    }
    if (!rt.hasCapability(feature.favorites)) {
      this.setData({ error: loc.t.app.moduleDisabled, items: [] })
      return
    }
    if (rt.session.state.state !== 'member') {
      this.setData({ error: loc.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.favorites.items({ limit: 50 })
      if (reqId !== favReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ items: page.items })
    } catch (error) {
      if (reqId !== favReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit), items: [] })
    } finally {
      if (reqId === favReqSeq) {
        this.setData({ loading: false })
      }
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
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    try {
      await rt.favorites.remove(id, { revision }, createIdempotencyKey())
      if (rt.getScopeEpoch() !== startEpoch) return
      this.setData({ items: this.data.items.filter((item) => item.id !== id) })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },
})
