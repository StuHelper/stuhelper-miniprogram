import type { ReviewView } from '@stuhelper/sdk/academic'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { localeLabels, pageLocaleData } from '../../i18n/index'
import type { WallPost } from '../../services/community'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

function sbSvg(body: string, stroke: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function buildSbIcons(stroke: string) {
  return {
    verify: sbSvg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>', stroke),
    calendar: sbSvg('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', stroke),
    review: sbSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>', stroke),
    folder: sbSvg('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>', stroke),
    bookmark: sbSvg('<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>', stroke),
    bell: sbSvg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>', stroke),
    server: sbSvg('<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/>', stroke),
    lang: sbSvg('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>', stroke),
    help: sbSvg('<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>', stroke),
    gear: sbSvg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>', stroke),
  }
}

const sbIconsLight = buildSbIcons('#2c2c2e')
const sbIconsDark = buildSbIcons('#e5e5ea')

function currentSbIcons() {
  try {
    const info = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
    return info.theme === 'dark' ? sbIconsDark : sbIconsLight
  } catch {
    return sbIconsLight
  }
}

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    sbIcons: sbIconsLight,
    localeLabel: '简体中文',
    subTab: 'notes' as 'notes' | 'reviews' | 'saves' | 'likes',
    showSidebar: false,
    sessionState: 'loading',
    isDemo: true,
    userId: 'demo-user-1',
    nickname: '',
    bio: '计算机学院 · 2024级',
    avatarLetter: '林',
    groupCount: 0,
    totalLikes: 0,
    myPosts: [] as WallPost[],
    likedPosts: [] as WallPost[],
    myReviews: [] as ReviewView[],
    favorites: [] as Favorite[],
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({
      ...loc,
      localeLabel: localeLabels[loc.locale],
      ...getNavMetrics(),
      sbIcons: currentSbIcons(),
      showSidebar: false,
    })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void; setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(false)
    tabBar?.syncLocale?.(3)
    void this.refresh()
  },

  onHide() {
    if (this.data.showSidebar) {
      this.setData({ showSidebar: false })
      const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
      tabBar?.setHidden?.(false)
    }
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

  setSidebar(open: boolean) {
    this.setData({ showSidebar: open })
    const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(open)
  },

  onOpenSidebar() {
    this.setSidebar(true)
  },

  onCloseSidebar() {
    this.setSidebar(false)
  },

  onOpenEditProfile() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/profile-edit/index' })
  },

  onOpenSettingsPage() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/settings/index' })
  },

  onOpenGeneralPage() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/general/index' })
  },

  onOpenLanguagePage() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/language/index' })
  },

  onProfileTap() {
    if (this.data.sessionState !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    wx.navigateTo({ url: '/packages/account/profile-edit/index' })
  },

  onOpenSchedule() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenMessages() {
    wx.switchTab({ url: '/pages/messages/index' })
  },

  onOpenResources() {
    this.setSidebar(false)
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenCourses() {
    wx.setStorageSync('stuhelper.dir_tab', 'course')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenMyReviews() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/academic/my-reviews/index' })
  },

  onOpenFavorites() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenNotifications() {
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/notifications/index' })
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
    this.setSidebar(false)
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenLegal(e: WechatMiniprogram.TouchEvent) {
    this.setSidebar(false)
    const slug = (e.currentTarget.dataset.slug as string) || 'terms'
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },
})
