import { registerPage, pageAction, isVisible } from '../../../services/page'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { getLocale, localeLabels, pageLocaleData } from '../../../i18n/index'
import { signOutMiniProgram } from '../../../services/auth'
import { getRuntime } from '../../../services/runtime'
import { PLACEHOLDER_API_BASE } from '../../../services/storage'

function svgIcon(body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#6e6e73" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const icons = {
  account: svgIcon('<circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
  general: svgIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  bell: svgIcon('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>'),
  lang: svgIcon('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
  lock: svgIcon('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  trash: svgIcon('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>'),
  server: svgIcon('<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/>'),
  help: svgIcon('<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
  info: svgIcon('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'),
}

registerPage({
  data: {
    ...pageLocaleData(),
    icons,
    localeLabel: localeLabels[getLocale()],
    hasCustomBackend: false,
    sessionState: 'loading',
    cacheSize: '',
    busy: false,
  },

  onShow() {
    const loc = pageLocaleData()
    const rt = getRuntime()
    let cacheSize = ''
    try {
      const info = wx.getStorageInfoSync()
      cacheSize = `${Math.max(0, info.currentSize)} KB`
    } catch {
      // Storage statistics are unavailable in some hosts.
    }
    this.setData({
      ...loc,
      localeLabel: localeLabels[loc.locale],
      hasCustomBackend: rt.baseUrl !== PLACEHOLDER_API_BASE,
      sessionState: rt.session.state.state,
      cacheSize,
    })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenGeneral() {
    wx.navigateTo({ url: '/packages/account/general/index' })
  },

  onOpenNotifications() {
    wx.navigateTo({ url: '/packages/account/notify-settings/index' })
  },

  onOpenLanguage() {
    wx.navigateTo({ url: '/packages/account/language/index' })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    const slug = (e.currentTarget.dataset.slug as string) || 'terms'
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },

  async onClearCache() {
    const rt = getRuntime()
    const current = pageAction(this, false)
    await rt.clearContentCaches()
    if (!current() || !isVisible(this)) return
    wx.showToast({ title: this.data.t.settings.cacheCleared, icon: 'success' })
    this.onShow()
  },

  onAbout() {
    wx.navigateTo({ url: '/packages/account/about/index' })
  },

  onSwitchAccount() {
    wx.navigateTo({ url: '/pages/auth/login/index' })
  },

  async onSignOut() {
    if (this.data.busy) return
    const rt = getRuntime()
    const current = pageAction(this, false)
    this.setData({ busy: true })
    try {
      await signOutMiniProgram(rt, false)
      if (current() && isVisible(this)) wx.showToast({ title: this.data.t.settings.signedOutToast, icon: 'none' })
    } catch {
      if (current() && isVisible(this)) wx.showToast({ title: this.data.t.settings.signOutFailed, icon: 'none' })
    } finally {
      if (current()) this.setData({ busy: false, sessionState: rt.session.state.state })
    }
  },

  async onUnbindWechat() {
    const rt = getRuntime()
    if (this.data.busy || rt.session.state.state !== 'member') return
    const epoch = rt.getAuthEpoch()
    const mounted = pageAction(this, false)
    const current = pageAction(this)
    this.setData({ busy: true })
    try {
      const result = await wx.showModal({ title: this.data.t.auth.unbindWechat, content: this.data.t.auth.unbindWechat })
      if (!result.confirm || !current() || !isVisible(this) || epoch !== rt.getAuthEpoch()) return
      await rt.session.api.unbindWechatMiniProgram(createIdempotencyKey())
      if (epoch !== rt.getAuthEpoch()) return
      rt.beginAuthTransition()
      rt.tokens.clearToken()
      rt.session.invalidate()
      if (mounted() && isVisible(this)) wx.showToast({ title: this.data.t.settings.unboundToast, icon: 'none' })
    } catch {
      if (current() && isVisible(this)) wx.showToast({ title: this.data.t.settings.unbindFailed, icon: 'none' })
    } finally {
      if (mounted()) this.setData({ busy: false, sessionState: rt.session.state.state })
    }
  },
}, { title: t => t.account.sidebarSettings, scoped: false })
