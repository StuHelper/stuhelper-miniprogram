import type { ReviewView } from '@stuhelper/sdk/academic'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { localeLabels, pageLocaleData, setLocale, supportedLocales, type Locale } from '../../i18n/index'
import type { WallPost } from '../../services/community'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { bootstrapRuntime, getRuntime } from '../../services/runtime'
import { API_BASE_OVERRIDE_KEY, createWxStorage, DEMO_MODE_KEY, PLACEHOLDER_API_BASE } from '../../services/storage'

const localeOptions = supportedLocales.map((code) => ({ code, label: localeLabels[code] }))

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    locales: localeOptions,
    subTab: 'notes' as 'notes' | 'reviews' | 'saves' | 'likes',
    showSettings: false,
    sessionState: 'loading',
    isDemo: true,
    userId: 'demo-user-1',
    nickname: '',
    bio: '计算机学院 · 2024级',
    avatarLetter: '林',
    apiBase: '',
    groupCount: 0,
    totalLikes: 0,
    myPosts: [] as WallPost[],
    likedPosts: [] as WallPost[],
    myReviews: [] as ReviewView[],
    favorites: [] as Favorite[],
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(3)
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
    const allPosts = rt.community.listPosts('all')
    const myPosts = allPosts.filter((p) => p.author === nickname)
    const likedPosts = allPosts.filter((p) => p.liked)
    const totalLikes = myPosts.reduce((sum, p) => sum + p.likes, 0) + likedPosts.length

    let myReviews: ReviewView[] = []
    let favorites: Favorite[] = []
    if (snap.state === 'member') {
      const [revRes, favRes] = await Promise.allSettled([
        rt.academic.myEntries({ limit: 20 }),
        rt.favorites.items({ limit: 30 }),
      ])
      if (revRes.status === 'fulfilled') myReviews = revRes.value.items
      if (favRes.status === 'fulfilled') favorites = favRes.value.items
    }

    this.setData({
      isDemo: rt.isDemo,
      sessionState: snap.state,
      userId: snap.session?.profile.id || 'guest',
      nickname,
      bio: typeof rawBio === 'string' && rawBio ? rawBio : 'StuHelper 校园成员',
      avatarLetter: nickname.slice(0, 1).toUpperCase() || 'S',
      apiBase: rt.baseUrl === PLACEHOLDER_API_BASE ? '' : rt.baseUrl,
      groupCount: rt.community.listGroups().length,
      totalLikes,
      myPosts,
      likedPosts,
      myReviews,
      favorites,
    })
  },

  onSwitchSubTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as 'notes' | 'reviews' | 'saves' | 'likes' | undefined
    if (tab) this.setData({ subTab: tab })
  },

  onOpenSettings() {
    this.setData({ showSettings: true })
  },

  onCloseSettings() {
    this.setData({ showSettings: false })
  },

  onProfileTap() {
    if (this.data.sessionState !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    this.setData({ showSettings: true })
  },

  onOpenSchedule() {
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenMessages() {
    wx.switchTab({ url: '/pages/messages/index' })
  },

  onOpenResources() {
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenCourses() {
    wx.setStorageSync('stuhelper.dir_tab', 'course')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onCompose() {
    wx.navigateTo({ url: '/packages/community/compose/index' })
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenFavoriteItem(e: WechatMiniprogram.TouchEvent) {
    const kind = e.currentTarget.dataset.kind as string | undefined
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    if (kind === 'resource') {
      wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
    } else if (kind === 'teacher') {
      wx.navigateTo({ url: `/packages/academic/teacher/index?id=${encodeURIComponent(id)}` })
    } else {
      wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
    }
  },

  onOpenVerification() {
    this.setData({ showSettings: false })
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    this.setData({ showSettings: false })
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
    tabBar?.syncLocale?.(3)
  },

  async onSignOut() {
    const rt = getRuntime()
    await rt.session.api.signOut(false).catch(() => {})
    rt.tokens.clearToken()
    rt.session.invalidate()
    this.setData({ showSettings: false })
    void this.refresh()
  },

  async onUnbindWechat() {
    const rt = getRuntime()
    await rt.session.api.unbindWechatMiniProgram(createIdempotencyKey()).catch(() => {})
    rt.tokens.clearToken()
    rt.session.invalidate()
    this.setData({ showSettings: false })
    void this.refresh()
  },
})
