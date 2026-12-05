import type { DirectoryItem } from '@stuhelper/sdk/academic'
import { formatBytes, localCategoryName } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import type { WallPost } from '../../../services/community'
import { getRuntime } from '../../../services/runtime'

const HISTORY_KEY = 'stuhelper.search_history'

Page({
  data: {
    ...pageLocaleData(),
    query: '',
    searched: false,
    history: ['数据结构', 'MOS Lab4', '工科数学分析'] as string[],
    suggestions: [
      '数据结构期末真题',
      '操作系统 MOS 避坑',
      '工科数分中值定理',
      '沙河图书馆插座',
      '计算机网络抓包',
      '人工智能大作业组队',
    ],
    courses: [] as DirectoryItem[],
    resources: [] as Array<{ id: string; title: string; meta: string }>,
    posts: [] as WallPost[],
  },

  onLoad() {
    try {
      const saved = wx.getStorageSync(HISTORY_KEY) as string[] | undefined
      if (Array.isArray(saved) && saved.length > 0) this.setData({ history: saved })
    } catch {
      // Keep defaults.
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    const query = e.detail.value
    this.setData({ query, searched: query.trim() ? this.data.searched : false })
  },

  onClear() {
    this.setData({ query: '', searched: false })
  },

  onPickKeyword(e: WechatMiniprogram.TouchEvent) {
    const q = e.currentTarget.dataset.q as string | undefined
    if (!q) return
    this.setData({ query: q })
    void this.runSearch(q)
  },

  onSearch() {
    const q = this.data.query.trim()
    if (!q) return
    void this.runSearch(q)
  },

  async runSearch(q: string) {
    const nextHist = [q, ...this.data.history.filter((h) => h !== q)].slice(0, 8)
    this.setData({ history: nextHist, searched: true })
    try {
      wx.setStorageSync(HISTORY_KEY, nextHist)
    } catch {
      // Ignore storage error.
    }

    const rt = getRuntime()
    const [courseRes, fileRes] = await Promise.allSettled([
      rt.academic.directory({ kind: 'course', q, limit: 10 }),
      rt.resources.list({ query: q, limit: 10 }),
    ])
    const posts = rt.community.listPosts('all', q)
    const courses = courseRes.status === 'fulfilled' ? courseRes.value.items : []
    const resources = fileRes.status === 'fulfilled'
      ? fileRes.value.items.map((r) => ({
          id: r.id,
          title: r.current?.metadata.title || r.id,
          meta: [
            localCategoryName(r.current?.category?.names, this.data.locale),
            formatBytes(r.current?.file?.size),
          ].filter(Boolean).join(' · '),
        }))
      : []
    this.setData({ courses, resources, posts })
  },

  onClearHistory() {
    this.setData({ history: [] })
    try {
      wx.removeStorageSync(HISTORY_KEY)
    } catch {
      // Ignore.
    }
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  onOpenResource(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },
})
