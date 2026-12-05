import type { DirectoryItem } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import type { WallPost } from '../../services/community'
import { getNavMetrics } from '../../services/layout'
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

interface ResourcePreviewRow {
  id: string
  title: string
  ext: string
  extClass: string
  meta: string
}

function extClassOf(ext: string): string {
  const low = ext.toLowerCase()
  if (low === 'pdf') return 'file-pdf'
  if (low === 'ppt' || low === 'pptx') return 'file-pptx'
  if (low === 'zip' || low === 'rar' || low === '7z') return 'file-zip'
  if (low === 'doc' || low === 'docx') return 'file-docx'
  return 'file-other'
}

function buildGreeting(name?: string): string {
  const hour = new Date().getHours()
  const prefix = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'
  return name ? `${prefix}，${name}` : prefix
}

function toResourceRow(item: ResourceItem, locale: string): ResourcePreviewRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const downloads = typeof item.download_count === 'number' ? `${item.download_count}次下载` : ''
  return {
    id: item.id,
    title: cur?.metadata.title || item.id,
    ext,
    extClass: extClassOf(ext),
    meta: [cat, size, downloads].filter(Boolean).join(' · '),
  }
}

Page({
  data: {
    ...pageLocaleData(),
    ...getNavMetrics(),
    isDemo: false,
    greeting: '',
    sessionState: 'loading',
    nextClassDate: '',
    nextClasses: [] as NextClassRow[],
    latestResources: [] as ResourcePreviewRow[],
    hotCourses: [] as DirectoryItem[],
    wallPreview: [] as WallPost[],
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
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
      wallPreview: rt.community.listPosts('all').slice(0, 2),
    })

    const [hot, nextDay, resPage] = await Promise.allSettled([
      rt.academic.directory({ kind: 'course', sort: 'hot', limit: 4 }),
      snap.state === 'member' ? rt.academic.nextClassDay() : Promise.resolve({ items: [] }),
      rt.capabilities.has(feature.resources)
        ? rt.resources.list({ limit: 3 })
        : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
    ])

    const hotCourses = hot.status === 'fulfilled' ? hot.value.items.slice(0, 4) : []
    const nextDayValue = nextDay.status === 'fulfilled' ? (nextDay.value as Record<string, unknown>) : null
    const nextClassDate = nextDayValue && typeof nextDayValue.date_label === 'string' ? nextDayValue.date_label : ''
    const nextClasses = nextDayValue && Array.isArray(nextDayValue.items)
      ? (nextDayValue.items as NextClassRow[]).slice(0, 3)
      : []
    const latestResources = resPage.status === 'fulfilled'
      ? resPage.value.items.slice(0, 3).map((item) => toResourceRow(item, this.data.locale))
      : []

    this.setData({ hotCourses, nextClassDate, nextClasses, latestResources })
  },

  onOpenSearch() {
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenCourses() {
    wx.setStorageSync('stuhelper.dir_tab', 'course')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenResources() {
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenSchedule() {
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenWall() {
    wx.switchTab({ url: '/pages/wall/index' })
  },

  onOpenMessages() {
    wx.switchTab({ url: '/pages/messages/index' })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenMe() {
    wx.switchTab({ url: '/pages/me/index' })
  },

  onOpenConsent() {
    wx.navigateTo({ url: '/pages/auth/consent/index' })
  },

  onOpenLogin() {
    wx.navigateTo({ url: '/pages/auth/login/index' })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenResourceDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
