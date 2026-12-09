import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.settings.about })
  },

  onCheckUpdate() {
    wx.showToast({ title: this.data.t.about.latestVersion, icon: 'none' })
  },

  onNetworkCheck() {
    const rt = getRuntime()
    const content = this.data.t.about.diagnosticsContent
      .replace('{baseUrl}', rt.baseUrl)
      .replace('{state}', rt.session.state.state)
    wx.showModal({
      title: this.data.t.about.diagnostics,
      content,
      showCancel: false,
    })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    const slug = (e.currentTarget.dataset.slug as string) || 'terms'
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },
})
