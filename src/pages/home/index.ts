import type { DirectoryItem } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { pageLocaleData } from '../../i18n/index'
import { getRuntime } from '../../services/runtime'

interface NextClassRow {
  course_id: string
  course_name: string
  start_time: string
  period_label: string
  location: string
  teacher: string
  tone?: string
}

function buildGreeting(nickname?: string): string {
  const hour = new Date().getHours()
  const name = nickname || '同学'
  if (hour < 6) return `夜深了，${name}`
  if (hour < 12) return `早上好，${name}`
  if (hour < 18) return `下午好，${name}`
  return `晚上好，${name}`
}

Page({
  data: {
    ...pageLocaleData(),
    isDemo: false,
    greeting: buildGreeting(),
    sessionState: 'loading',
    canFavorites: true,
    canNotifications: true,
    nextClassDate: '',
    nextClasses: [] as NextClassRow[],
    hotCourses: [] as DirectoryItem[],
    unreadCount: 0,
  },

  onShow() {
    this.setData(pageLocaleData())
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(0)
    void this.refresh()
  },

  async refresh() {
    const rt = getRuntime()
    if (rt.capabilities.state.status === 'idle') {
      await rt.capabilities.load()
    }
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    const snap = rt.session.state
    this.setData({
      isDemo: rt.isDemo,
      sessionState: snap.state,
      greeting: buildGreeting(snap.session?.profile.nickname),
      canFavorites: rt.capabilities.has(feature.favorites),
      canNotifications: rt.capabilities.has(feature.notifications),
    })

    const [hot, nextDay, unread] = await Promise.allSettled([
      rt.academic.directory({ kind: 'course', sort: 'hot', limit: 5 }),
      snap.state === 'member' ? rt.academic.nextClassDay() : Promise.resolve({ items: [] }),
      snap.state === 'member' && rt.capabilities.has(feature.notifications)
        ? rt.notifications.summary()
        : Promise.resolve({ total: 0 }),
    ])

    const hotCourses = hot.status === 'fulfilled' ? hot.value.items.slice(0, 5) : []
    const nextDayValue = nextDay.status === 'fulfilled' ? (nextDay.value as Record<string, unknown>) : null
    const nextClassDate = nextDayValue && typeof nextDayValue.date_label === 'string'
      ? nextDayValue.date_label
      : ''
    const nextClasses = nextDayValue && Array.isArray(nextDayValue.items)
      ? (nextDayValue.items as NextClassRow[]).slice(0, 4)
      : []
    const unreadCount = unread.status === 'fulfilled' ? unread.value.total : 0

    this.setData({ hotCourses, nextClassDate, nextClasses, unreadCount })
  },

  onOpenSearch() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenDirectory() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenTeachers() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenSchedule() {
    wx.switchTab({ url: '/pages/schedule/index' })
  },

  onOpenMe() {
    wx.switchTab({ url: '/pages/me/index' })
  },

  onOpenLogin() {
    wx.navigateTo({ url: '/pages/auth/login/index' })
  },

  onOpenConsent() {
    wx.navigateTo({ url: '/pages/auth/consent/index' })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenMyReviews() {
    wx.navigateTo({ url: '/packages/academic/my-reviews/index' })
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
