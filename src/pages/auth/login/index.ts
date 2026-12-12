import { registerPage, pageAction, isVisible } from '../../../services/page'
import { pageLocaleData } from '../../../i18n/index'
import { completeWechatCodeLogin, wxLoginCode } from '../../../services/auth'
import { getRuntime } from '../../../services/runtime'

registerPage({
  data: {
    ...pageLocaleData(),
    loading: false,
    error: '',
  },

  async onWechatLogin() {
    if (this.data.loading) return
    this.setData({ loading: true, error: '' })
    const active = pageAction(this, false)
    try {
      const rt = getRuntime()
      const epoch = rt.getAuthEpoch()
      const code = await wxLoginCode()
      if (!active() || !isVisible(this) || epoch !== rt.getAuthEpoch()) return
      const outcome = await completeWechatCodeLogin(getRuntime(), code)
      if (!active() || !isVisible(this)) return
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
      if (active()) this.setData({ error: this.data.t.app.unavailable })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
}, { title: t => t.auth.title, scoped: false })
