import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { localeLabels, pageLocaleData, setLocale, supportedLocales, type Locale } from '../../i18n/index'
import { getNavMetrics } from '../../services/layout'
import { bootstrapRuntime, getRuntime } from '../../services/runtime'
import { API_BASE_OVERRIDE_KEY, createWxStorage, DEMO_MODE_KEY, PLACEHOLDER_API_BASE } from '../../services/storage'

const localeOptions = supportedLocales.map((code) => ({ code, label: localeLabels[code] }))

Page({
  data: {
    ...pageLocaleData(),
    ...getNavMetrics(),
    locales: localeOptions,
    sessionState: 'loading',
    isDemo: true,
    nickname: '',
    bio: 'StuHelper 校园成员',
    avatarLetter: 'S',
    apiBase: '',
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(4)
    void this.refresh()
  },

  async refresh() {
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    const snap = rt.session.state
    const nickname = snap.session?.profile.nickname || this.data.t.account.guest
    const rawBio = (snap.session?.profile as Record<string, unknown> | undefined)?.bio
    this.setData({
      isDemo: rt.isDemo,
      sessionState: snap.state,
      nickname,
      bio: typeof rawBio === 'string' && rawBio ? rawBio : 'StuHelper 校园成员',
      avatarLetter: nickname.slice(0, 1).toUpperCase() || 'S',
      apiBase: rt.baseUrl === PLACEHOLDER_API_BASE ? '' : rt.baseUrl,
    })
  },

  onProfileTap() {
    if (this.data.sessionState !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenSchedule() {
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenResources() {
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenFavorites() {
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenMyReviews() {
    wx.navigateTo({ url: '/packages/academic/my-reviews/index' })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenNotifications() {
    wx.navigateTo({ url: '/packages/account/notifications/index' })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    const slug = (e.currentTarget.dataset.slug as string) || 'terms'
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },

  onEnableDemo() {
    const storage = createWxStorage()
    storage.set(DEMO_MODE_KEY, '1')
    bootstrapRuntime()
    wx.showToast({ title: '已切换演示数据', icon: 'none' })
    void this.refresh()
  },

  onDisableDemo() {
    const storage = createWxStorage()
    storage.set(DEMO_MODE_KEY, '0')
    bootstrapRuntime()
    this.setData({ isDemo: false })
  },

  onApiInput(e: WechatMiniprogram.Input) {
    this.setData({ apiBase: e.detail.value })
  },

  onSaveApiBase() {
    const url = this.data.apiBase.trim().replace(/\/+$/, '')
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      wx.showToast({ title: '请填写 http(s):// 域名', icon: 'none' })
      return
    }
    const storage = createWxStorage()
    storage.set(API_BASE_OVERRIDE_KEY, url)
    storage.set(DEMO_MODE_KEY, '0')
    bootstrapRuntime({ baseUrl: url, demo: false })
    wx.showToast({ title: '后端地址已保存', icon: 'success' })
    void this.refresh()
  },

  onSelectLocale(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as Locale | undefined
    if (!code) return
    setLocale(code)
    this.setData(pageLocaleData())
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(4)
  },

  async onSignOut() {
    const rt = getRuntime()
    await rt.session.api.signOut(false).catch(() => {})
    rt.tokens.clearToken()
    rt.session.invalidate()
    void this.refresh()
  },

  async onUnbindWechat() {
    const rt = getRuntime()
    await rt.session.api.unbindWechatMiniProgram(createIdempotencyKey()).catch(() => {})
    rt.tokens.clearToken()
    rt.session.invalidate()
    void this.refresh()
  },
})
