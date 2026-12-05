import type { DirectoryItem } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import { WALL_CHANNELS, type WallPost } from '../../services/community'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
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

function toResourceRow(item: ResourceItem, locale: string): ResourcePreviewRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const dl = typeof item.download_count === 'number' ? `${item.download_count}次下载` : ''
  return {
    id: item.id,
    title: cur?.metadata.title || item.id,
    ext,
    extClass: extClassOf(ext),
    meta: [cat, size, dl].filter(Boolean).join(' · '),
  }
}

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    topTab: 'explore' as 'following' | 'explore' | 'campus',
    channels: WALL_CHANNELS,
    channel: 'all',
    showSearch: false,
    showDrawer: false,
    query: '',
    isDemo: false,
    sessionState: 'loading',
    leftPosts: [] as WallPost[],
    rightPosts: [] as WallPost[],
    nextClassDate: '',
    nextClasses: [] as NextClassRow[],
    latestResources: [] as ResourcePreviewRow[],
    hotCourses: [] as DirectoryItem[],
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics(), showDrawer: false })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void; setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(false)
    tabBar?.syncLocale?.(0)
    void this.refresh()
  },

  onHide() {
    if (this.data.showDrawer) {
      this.setData({ showDrawer: false })
      const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
      tabBar?.setHidden?.(false)
    }
  },

  refreshPosts() {
    const posts = getRuntime().community.listPosts(this.data.channel, this.data.query)
    const leftPosts: WallPost[] = []
    const rightPosts: WallPost[] = []
    posts.forEach((p, idx) => {
      if (idx % 2 === 0) leftPosts.push({ ...p })
      else rightPosts.push({ ...p })
    })
    this.setData({ leftPosts, rightPosts })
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
    })
    this.refreshPosts()

    const [hot, nextDay, resPage] = await Promise.allSettled([
      rt.academic.directory({ kind: 'course', sort: 'hot', limit: 5 }),
      snap.state === 'member' ? rt.academic.nextClassDay() : Promise.resolve({ items: [] }),
      rt.capabilities.has(feature.resources)
        ? rt.resources.list({ limit: 4 })
        : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
    ])

    const hotCourses = hot.status === 'fulfilled' ? hot.value.items.slice(0, 5) : []
    const nextDayValue = nextDay.status === 'fulfilled' ? (nextDay.value as Record<string, unknown>) : null
    const nextClassDate = nextDayValue && typeof nextDayValue.date_label === 'string' ? nextDayValue.date_label : ''
    const nextClasses = nextDayValue && Array.isArray(nextDayValue.items)
      ? (nextDayValue.items as NextClassRow[]).slice(0, 3)
      : []
    const latestResources = resPage.status === 'fulfilled'
      ? resPage.value.items.slice(0, 4).map((item) => toResourceRow(item, this.data.locale))
      : []

    this.setData({ hotCourses, nextClassDate, nextClasses, latestResources })
  },

  onSwitchTopTab(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.tab as 'following' | 'explore' | 'campus' | undefined
    if (!next || next === this.data.topTab) return
    this.setData({ topTab: next })
  },

  onSelectChannel(e: WechatMiniprogram.TouchEvent) {
    const ch = e.currentTarget.dataset.ch as string | undefined
    if (!ch || ch === this.data.channel) return
    this.setData({ channel: ch })
    this.refreshPosts()
  },

  onToggleSearch() {
    wx.navigateTo({ url: '/packages/community/search/index' })
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
    this.refreshPosts()
  },

  onSearchConfirm() {
    this.refreshPosts()
  },

  onToggleDrawer() {
    const next = !this.data.showDrawer
    this.setData({ showDrawer: next })
    const tabBar = this.getTabBar?.() as { setHidden?: (h: boolean) => void } | undefined
    tabBar?.setHidden?.(next)
  },

  onToggleLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    getRuntime().community.toggleLike(id)
    this.refreshPosts()
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },

  onOpenCourses() {
    wx.setStorageSync('stuhelper.dir_tab', 'course')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenResources() {
    this.setData({ showDrawer: false })
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
  },

  onOpenSchedule() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenFavorites() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/account/favorites/index' })
  },

  onOpenVerification() {
    this.setData({ showDrawer: false })
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },

  onOpenConsent() {
    wx.navigateTo({ url: '/pages/auth/consent/index' })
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

  async onPullDownRefresh() {
    await this.refresh()
    wx.stopPullDownRefresh()
  },
})
