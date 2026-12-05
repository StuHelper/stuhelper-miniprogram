import { Mutation } from '@stuhelper/sdk/mutation'
import { localeLabels, pageLocaleData, setLocale, supportedLocales } from '../../i18n/index'
import { signOutMiniProgram } from '../../services/auth'
import { getRuntime } from '../../services/runtime'

const unbindMutation = new Mutation()

Page({
  data: {
    ...pageLocaleData(),
    sessionState: 'guest',
    nickname: '',
    localeNames: supportedLocales.map((code) => localeLabels[code]),
    localeIndex: 0,
  },

  onShow() {
    const loc = pageLocaleData()
    const idx = supportedLocales.indexOf(loc.locale)
    const rt = getRuntime()
    const snap = rt.session.state
    this.setData({
      ...loc,
      localeIndex: idx >= 0 ? idx : 0,
      sessionState: snap.state,
      nickname: snap.session?.profile.nickname ?? '',
    })
    wx.setNavigationBarTitle({ title: loc.t.tabs.me })
  },

  onProfileTap() {
    const state = getRuntime().session.state.state
    if (state === 'consent') {
      wx.navigateTo({ url: '/pages/auth/consent/index' })
      return
    }
    if (state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
    }
  },

  onNavigate(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string | undefined
    if (url) wx.navigateTo({ url })
  },

  onLocaleChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value)
    const next = supportedLocales[idx]
    if (!next) return
    setLocale(next)
    const loc = pageLocaleData()
    this.setData({ ...loc, localeIndex: idx })
    wx.setNavigationBarTitle({ title: loc.t.tabs.me })
  },

  async onSignOut() {
    try {
      await signOutMiniProgram(getRuntime(), false)
      this.setData({ sessionState: 'guest', nickname: '' })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  async onSignOutAll() {
    try {
      await signOutMiniProgram(getRuntime(), true)
      this.setData({ sessionState: 'guest', nickname: '' })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  async onUnbindWechat() {
    const rt = getRuntime()
    try {
      await unbindMutation.run('DELETE /api/v1/auth/wechat/miniprogram/binding', undefined, (_b, key) =>
        rt.session.api.unbindWechatMiniProgram(key),
      )
      await signOutMiniProgram(rt, false)
      this.setData({ sessionState: 'guest', nickname: '' })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
