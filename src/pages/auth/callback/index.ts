import { registerPage, pageAction, isVisible } from '../../../services/page'
import { ApiError } from '@stuhelper/sdk/errors'
import { pageLocaleData } from '../../../i18n/index'
import { completeWechatBindCallback } from '../../../services/auth'
import { getRuntime } from '../../../services/runtime'

registerPage({
  data: {
    ...pageLocaleData(),
    loading: true,
    error: '',
  },

  async onLoad(query: Record<string, string | undefined>) {
    const loc = pageLocaleData()
    this.setData(loc)
    const cancelled = query.cancelled === '1' || query.cancelled === 'true'
    const code = query.code
    const active = pageAction(this, false)
    try {
      const result = await completeWechatBindCallback(getRuntime(), code, cancelled)
      if (!active() || !isVisible(this)) return
      if (result.kind === 'consent') {
        wx.redirectTo({ url: '/pages/auth/consent/index' })
      } else {
        wx.switchTab({ url: '/pages/home/index' })
      }
    } catch (error) {
      if (!active()) return
      const msg = error instanceof ApiError && error.code === 'cancelled'
        ? loc.t.auth.bindingCancelled
        : loc.t.auth.bindingFailed
      this.setData({ loading: false, error: msg })
    }
  },

  onRetry() {
    wx.redirectTo({ url: '/pages/auth/login/index' })
  },
}, { title: t => t.auth.bindingTitle, scoped: false })
