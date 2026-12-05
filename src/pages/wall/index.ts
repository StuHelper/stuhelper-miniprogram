import { pageLocaleData } from '../../i18n/index'
import { WALL_CHANNELS, type WallPost } from '../../services/community'
import { getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    ...getNavMetrics(),
    channels: WALL_CHANNELS,
    channel: 'all',
    query: '',
    leftPosts: [] as WallPost[],
    rightPosts: [] as WallPost[],
  },

  onShow() {
    this.setData({ ...pageLocaleData(), ...getNavMetrics() })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(2)
    this.refresh()
  },

  refresh() {
    const posts = getRuntime().community.listPosts(this.data.channel, this.data.query)
    const leftPosts: WallPost[] = []
    const rightPosts: WallPost[] = []
    posts.forEach((p, idx) => {
      if (idx % 2 === 0) leftPosts.push({ ...p })
      else rightPosts.push({ ...p })
    })
    this.setData({ leftPosts, rightPosts })
  },

  onSelectChannel(e: WechatMiniprogram.TouchEvent) {
    const ch = e.currentTarget.dataset.ch as string | undefined
    if (!ch || ch === this.data.channel) return
    this.setData({ channel: ch })
    this.refresh()
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
    this.refresh()
  },

  onSearch() {
    this.refresh()
  },

  onToggleLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    getRuntime().community.toggleLike(id)
    this.refresh()
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },

  onCompose() {
    wx.navigateTo({ url: '/packages/community/compose/index' })
  },

  onPullDownRefresh() {
    this.refresh()
    wx.stopPullDownRefresh()
  },
})
