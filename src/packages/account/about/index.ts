import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
  },

  onCheckUpdate() {
    wx.showToast({ title: '当前已是最新版本', icon: 'none' })
  },

  onNetworkCheck() {
    const rt = getRuntime()
    wx.showModal({
      title: '网络与接口诊断',
      content: rt.isDemo
        ? '当前运行在内置演示模式，无需外部网络请求。可在「通用设置」关闭演示模式并填入真实 HTTPS 域名。'
        : `当前目标后端：${rt.baseUrl}\n认证状态：${rt.session.state.state}`,
      showCancel: false,
    })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    const slug = (e.currentTarget.dataset.slug as string) || 'terms'
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },
})
