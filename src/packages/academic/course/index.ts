import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    courseId: '',
    course: null as CatalogObject | null,
    reviews: [] as ReviewView[],
    favorite: null as Favorite | null,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = query.id ? decodeURIComponent(query.id) : ''
    this.setData({ courseId: id })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.academic.courseDetail })
    if (this.data.courseId) void this.loadCourse()
  },

  onReload() {
    if (this.data.courseId) void this.loadCourse()
  },

  async loadCourse() {
    const id = this.data.courseId
    const rt = getRuntime()
    this.setData({ loading: true, error: '' })
    try {
      const [course, reviewPage] = await Promise.all([
        rt.academic.object(id),
        rt.academic.reviews({ kind: 'course', target_id: id, limit: 20 }),
      ])
      this.setData({ course, reviews: reviewPage.items })
      if (rt.session.state.state === 'member') {
        void rt.academic.recordRecentCourse(id).catch(() => {})
        const favMap = await rt.favorites.lookup('course', [id]).catch(() => new Map<string, Favorite>())
        this.setData({ favorite: favMap.get(id) ?? null })
      }
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  onWriteReview() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    wx.navigateTo({
      url: `/packages/academic/review-compose/index?kind=course&targetId=${encodeURIComponent(this.data.courseId)}`,
    })
  },

  async onToggleFavorite() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      const current = this.data.favorite
      if (current) {
        await rt.favorites.remove(current.id, { revision: current.revision }, createIdempotencyKey())
        this.setData({ favorite: null })
      } else {
        const added = await rt.favorites.add({ kind: 'course', target_id: this.data.courseId }, createIdempotencyKey())
        this.setData({ favorite: added })
      }
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  async onUpvote(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      await rt.academic.vote(id, 1, createIdempotencyKey())
      void this.loadCourse()
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
