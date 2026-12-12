import { registerPage } from '../../../services/page'
import { pageLocaleData } from '../../../i18n/index'
import { bootstrapRuntime, getRuntime } from '../../../services/runtime'
import {
  API_BASE_OVERRIDE_KEY,
  isValidHttpsOrigin,
  PLACEHOLDER_API_BASE,
  SEARCH_HISTORY_ENABLED_KEY,
  SEARCH_HISTORY_KEY,
} from '../../../services/storage'

registerPage({
  data: {
    ...pageLocaleData(),
    apiBase: '',
    saveHistory: true,
  },

  onShow() {
    const loc = pageLocaleData()
    const rt = getRuntime()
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

  async onSaveApiBase() {
    const url = this.data.apiBase.trim().replace(/\/+$/, '')
    if (!isValidHttpsOrigin(url)) {
      wx.showToast({ title: this.data.t.general.apiBaseInvalid, icon: 'none' })
      return
    }
    const previous = getRuntime()
    const storage = previous.storage
    if (previous.baseUrl !== url) {
      previous.beginAuthTransition()
      previous.tokens.clearToken()
      previous.session.invalidate()
      storage.set(API_BASE_OVERRIDE_KEY, url)
      const next = bootstrapRuntime({ baseUrl: url, storage })
      next.session.invalidate()
      wx.reLaunch({ url: '/pages/home/index' })
      return
    }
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
}, { title: t => t.settings.general, scoped: false })
