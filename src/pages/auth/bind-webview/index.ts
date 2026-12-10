import { wechatMiniProgramBindPath } from '@stuhelper/sdk/domains/session'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    url: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.auth.bindingTitle })
  },

  onLoad(query: Record<string, string | undefined>) {
    const raw = query.url ? decodeURIComponent(query.url) : ''
    const base = getRuntime().baseUrl
    // Only open binding URLs on the configured StuHelper origin.
    if (raw.startsWith(`${base}${wechatMiniProgramBindPath}`)) {
      this.setData({ url: raw })
    }
  },
})
