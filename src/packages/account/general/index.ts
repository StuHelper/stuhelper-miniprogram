import { pageLocaleData } from '../../../i18n/index'
import { bootstrapRuntime, getRuntime } from '../../../services/runtime'
import { API_BASE_OVERRIDE_KEY, createWxStorage, DEMO_MODE_KEY, PLACEHOLDER_API_BASE } from '../../../services/storage'

Page({
  data: {
    ...pageLocaleData(),
    isDemo: true,
    apiBase: '',
    systemFont: true,
    autoRefresh: true,
    saveHistory: true,
    mobileWarn: true,
  },

  onShow() {
    const rt = getRuntime()
    this.setData({
      ...pageLocaleData(),
      isDemo: rt.isDemo,
      apiBase: rt.baseUrl === PLACEHOLDER_API_BASE ? '' : rt.baseUrl,
    })
  },

  onToggleDemo(e: WechatMiniprogram.SwitchChange) {
    const enabled = !!e.detail.value
    const storage = createWxStorage()
    storage.set(DEMO_MODE_KEY, enabled ? '1' : '0')
    bootstrapRuntime({ demo: enabled })
    this.setData({ isDemo: enabled })
    wx.showToast({ title: enabled ? '已开启演示模式' : '已切换真实后端模式', icon: 'none' })
  },

  onApiInput(e: WechatMiniprogram.Input) {
    this.setData({ apiBase: e.detail.value })
  },

  onSaveApiBase() {
    const url = this.data.apiBase.trim().replace(/\/+$/, '')
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      wx.showToast({ title: '请输入有效的 http(s):// 域名', icon: 'none' })
      return
    }
    const storage = createWxStorage()
    storage.set(API_BASE_OVERRIDE_KEY, url)
    storage.set(DEMO_MODE_KEY, '0')
    bootstrapRuntime({ baseUrl: url, demo: false })
    wx.showToast({ title: '后端地址已保存', icon: 'success' })
  },

  onToggleSystemFont(e: WechatMiniprogram.SwitchChange) {
    this.setData({ systemFont: !!e.detail.value })
  },

  onToggleAutoRefresh(e: WechatMiniprogram.SwitchChange) {
    this.setData({ autoRefresh: !!e.detail.value })
  },

  onToggleHistory(e: WechatMiniprogram.SwitchChange) {
    this.setData({ saveHistory: !!e.detail.value })
  },

  onToggleMobileWarn(e: WechatMiniprogram.SwitchChange) {
    this.setData({ mobileWarn: !!e.detail.value })
  },
})
