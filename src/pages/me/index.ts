import { Mutation } from '@stuhelper/sdk/mutation'
import { localeLabels, pageLocaleData, setLocale, supportedLocales } from '../../i18n/index'
import { signOutMiniProgram } from '../../services/auth'
import { bootstrapRuntime, getRuntime } from '../../services/runtime'
import { DEMO_MODE_KEY } from '../../services/storage'

const unbindMutation = new Mutation()

Page({
  data: {
    ...pageLocaleData(),
    isDemo: false,
    baseUrl: '',
    sessionState: 'guest',
    nickname: '',
    bio: '',
    avatarInitial: 'S',
    localeNames: supportedLocales.map((code) => localeLabels[code]),
    localeIndex: 0,
  },

  onShow() {
    const loc = pageLocaleData()
    const idx = supportedLocales.indexOf(loc.locale)
    const rt = getRuntime()
    const snap = rt.session.state
    const nickname = snap.session?.profile.nickname ?? ''
    const bio = typeof snap.session?.profile.bio === 'string' ? snap.session.profile.bio : ''
    this.setData({
      ...loc,
      isDemo: rt.isDemo,
      baseUrl: rt.baseUrl,
      localeIndex: idx >= 0 ? idx : 0,
      sessionState: snap.state,
      nickname,
      bio,
      avatarInitial: nickname ? nickname.slice(0, 1) : 'S',
    })
    wx.setNavigationBarTitle({ title: loc.t.tabs.me })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(3)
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
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(3)
  },

  async onToggleDemoMode() {
    const rt = getRuntime()
    const nextDemo = !rt.isDemo
    rt.storage.set(DEMO_MODE_KEY, nextDemo ? '1' : '0')
    const nextRt = bootstrapRuntime({ demo: nextDemo })
    await Promise.allSettled([nextRt.capabilities.load(), nextRt.session.reload()])
    const snap = nextRt.session.state
    const nickname = snap.session?.profile.nickname ?? ''
    this.setData({
      isDemo: nextRt.isDemo,
      baseUrl: nextRt.baseUrl,
      sessionState: snap.state,
      nickname,
      bio: typeof snap.session?.profile.bio === 'string' ? snap.session.profile.bio : '',
      avatarInitial: nickname ? nickname.slice(0, 1) : 'S',
    })
    wx.showToast({ title: nextDemo ? '已切换至演示数据' : '已切换至真实后端', icon: 'none' })
  },

  async onSignOut() {
    try {
      await signOutMiniProgram(getRuntime(), false)
      this.setData({ sessionState: 'guest', nickname: '', bio: '', avatarInitial: 'S' })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  async onSignOutAll() {
    try {
      await signOutMiniProgram(getRuntime(), true)
      this.setData({ sessionState: 'guest', nickname: '', bio: '', avatarInitial: 'S' })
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
      this.setData({ sessionState: 'guest', nickname: '', bio: '', avatarInitial: 'S' })
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
