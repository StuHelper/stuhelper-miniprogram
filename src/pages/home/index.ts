import { feature } from '@stuhelper/sdk/capabilities'
import { pageLocaleData } from '../../i18n/index'
import { getRuntime } from '../../services/runtime'

interface RecentCourseRow {
  id: string
  name: string
  code?: string
}

Page({
  data: {
    ...pageLocaleData(),
    sessionState: 'loading',
    canFavorites: true,
    canNotifications: true,
    nextClassText: '',
    recentCourses: [] as RecentCourseRow[],
    unreadCount: 0,
  },

  onShow() {
    this.setData(pageLocaleData())
    void this.refresh()
  },

  async refresh() {
    const rt = getRuntime()
    if (rt.capabilities.state.status === 'idle') {
      await rt.capabilities.load()
    }
    const snap = rt.session.state
    this.setData({
      sessionState: snap.state,
      canFavorites: rt.capabilities.has(feature.favorites),
      canNotifications: rt.capabilities.has(feature.notifications),
    })
    if (snap.state !== 'member') {
      this.setData({ nextClassText: '', recentCourses: [], unreadCount: 0 })
      return
    }
    const [nextDay, recent, unread] = await Promise.allSettled([
      rt.academic.nextClassDay(),
      rt.academic.recentCourses(),
      rt.capabilities.has(feature.notifications) ? rt.notifications.summary() : Promise.resolve({ total: 0 }),
    ])
    const nextClassText = nextDay.status === 'fulfilled' && typeof nextDay.value.summary === 'string'
      ? nextDay.value.summary
      : ''
    const recentCourses = recent.status === 'fulfilled' && Array.isArray(recent.value.items)
      ? (recent.value.items as RecentCourseRow[]).slice(0, 5)
      : []
    const unreadCount = unread.status === 'fulfilled' ? unread.value.total : 0
    this.setData({ nextClassText, recentCourses, unreadCount })
  },

  onOpenSearch() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenDirectory() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenConsent() {
    wx.navigateTo({ url: '/pages/auth/consent/index' })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenFavorites() {
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenNotifications() {
    wx.navigateTo({ url: '/packages/account/notifications/index' })
  },
})
