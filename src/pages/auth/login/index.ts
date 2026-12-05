import { pageLocaleData } from '../../../i18n/index'
import { completeWechatCodeLogin, wxLoginCode } from '../../../services/auth'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.auth.title })
  },

  async onWechatLogin() {
    if (this.data.loading) return
    this.setData({ loading: true, error: '' })
    try {
      const code = await wxLoginCode()
      const outcome = await completeWechatCodeLogin(getRuntime(), code)
      if (outcome.kind === 'bind_required') {
        wx.navigateTo({
          url: `/pages/auth/bind-webview/index?url=${encodeURIComponent(outcome.bindUrl)}`,
        })
        return
      }
      if (outcome.kind === 'consent') {
        wx.redirectTo({ url: '/pages/auth/consent/index' })
        return
      }
      wx.switchTab({ url: '/pages/home/index' })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
