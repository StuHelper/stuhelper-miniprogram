import { pageLocaleData } from '../../../i18n/index'
import { bootstrapRuntime, getRuntime } from '../../../services/runtime'
import {
  API_BASE_OVERRIDE_KEY,
  createWxStorage,
  PLACEHOLDER_API_BASE,
  SEARCH_HISTORY_ENABLED_KEY,
  SEARCH_HISTORY_KEY,
} from '../../../services/storage'

Page({
  data: {
    ...pageLocaleData(),
    apiBase: '',
    saveHistory: true,
  },

  onShow() {
    const loc = pageLocaleData()
    const rt = getRuntime()
    wx.setNavigationBarTitle({ title: loc.t.settings.general })
    const savedPref = rt.storage.get(SEARCH_HISTORY_ENABLED_KEY)
    this.setData({
      ...loc,
      apiBase: rt.baseUrl === PLACEHOLDER_API_BASE ? '' : rt.baseUrl,
      saveHistory: savedPref !== '0',
    })
  },

  onApiInput(e: WechatMiniprogram.Input) {
    this.setData({ apiBase: e.detail.value })
  },

  onSaveApiBase() {
    const url = this.data.apiBase.trim().replace(/\/+$/, '')
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      wx.showToast({ title: this.data.t.general.apiBaseInvalid, icon: 'none' })
      return
    }
    const storage = createWxStorage()
    storage.set(API_BASE_OVERRIDE_KEY, url)
    bootstrapRuntime({ baseUrl: url })
    wx.showToast({ title: this.data.t.general.apiBaseSaved, icon: 'success' })
  },

  onToggleHistory(e: WechatMiniprogram.SwitchChange) {
    const enabled = Boolean(e.detail.value)
    const rt = getRuntime()
    rt.storage.set(SEARCH_HISTORY_ENABLED_KEY, enabled ? '1' : '0')
    if (!enabled) {
      rt.storage.remove(SEARCH_HISTORY_KEY)
    }
    this.setData({ saveHistory: enabled })
  },
})
