import { ApiError } from '@stuhelper/sdk/errors'
import { pageLocaleData } from '../../../i18n/index'
import { completeWechatBindCallback } from '../../../services/auth'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    loading: true,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.auth.bindingTitle })
  },

  async onLoad(query: Record<string, string | undefined>) {
    const loc = pageLocaleData()
    this.setData(loc)
    const cancelled = query.cancelled === '1' || query.cancelled === 'true'
    const code = query.code
    try {
      const result = await completeWechatBindCallback(getRuntime(), code, cancelled)
      if (result.kind === 'consent') {
        wx.redirectTo({ url: '/pages/auth/consent/index' })
      } else {
        wx.switchTab({ url: '/pages/home/index' })
      }
    } catch (error) {
      const msg = error instanceof ApiError && error.code === 'cancelled'
        ? loc.t.auth.bindingCancelled
        : loc.t.auth.bindingFailed
      this.setData({ loading: false, error: msg })
    }
  },

  onRetry() {
    wx.redirectTo({ url: '/pages/auth/login/index' })
  },
})
