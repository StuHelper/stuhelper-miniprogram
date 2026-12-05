import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { fileExtension, formatBytes, localCategoryName } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

interface DimBar {
  key: string
  label: string
  val: string
  pct: number
}

interface CourseResourceRow {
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

Page({
  data: {
    ...pageLocaleData(),
    courseId: '',
    course: null as CatalogObject | null,
    recommendPercent: null as number | null,
    reviewCount: 0,
    dimBars: [] as DimBar[],
    resources: [] as CourseResourceRow[],
    reviews: [] as ReviewView[],
    favorite: null as Favorite | null,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string>) {
    const courseId = decodeURIComponent(query.id || '')
    this.setData({ courseId })
    if (courseId) void this.loadCourse()
  },

  onShow() {
    this.setData(pageLocaleData())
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
      const [course, reviewPage, resPage] = await Promise.all([
        rt.academic.object(id),
        rt.academic.reviews({ kind: 'course', target_id: id, limit: 20 }),
        rt.capabilities.has(feature.resources)
          ? rt.resources.list({ course_id: id, limit: 10 }).catch(() => ({ items: [], total: 0, next_cursor: '' }))
          : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
      ])
      const rawDims = (course.dimensions ?? {}) as Record<string, number>
      const t = this.data.t
      const dimLabels: Array<[string, string]> = [
        ['recommendation', t.academic.dimRecommendation],
        ['quality', t.academic.dimQuality],
        ['difficulty', t.academic.dimDifficulty],
        ['workload', t.academic.dimWorkload],
        ['grading', t.academic.dimGrading],
      ]
      const dimBars = dimLabels
        .filter(([k]) => typeof rawDims[k] === 'number')
        .map(([k, label]) => ({
          key: k,
          label,
          val: Number(rawDims[k]).toFixed(1),
          pct: Math.min(100, Math.max(0, Math.round((Number(rawDims[k]) / 5) * 100))),
        }))
      const resources: CourseResourceRow[] = resPage.items.map((item) => {
        const ext = fileExtension(item.current?.file?.filename)
        const cat = localCategoryName(item.current?.category?.names, this.data.locale)
        const size = formatBytes(item.current?.file?.size)
        return {
          id: item.id,
          title: item.current?.metadata.title || item.id,
          ext,
          extClass: extClassOf(ext),
          meta: [cat, size].filter(Boolean).join(' · '),
        }
      })
      this.setData({
        course,
        recommendPercent: typeof course.recommend_percent === 'number' ? course.recommend_percent : null,
        reviewCount: typeof course.review_count === 'number' ? course.review_count : reviewPage.items.length,
        dimBars,
        resources,
        reviews: reviewPage.items,
      })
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
    wx.navigateTo({ url: `/packages/academic/review-compose/index?kind=course&id=${encodeURIComponent(this.data.courseId)}` })
  },

  onOpenResource(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  async onToggleFavorite() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      if (this.data.favorite) {
        await rt.favorites.remove(this.data.favorite.id, { revision: this.data.favorite.revision }, createIdempotencyKey())
        this.setData({ favorite: null })
      } else {
        const created = await rt.favorites.add({ kind: 'course', target_id: this.data.courseId }, createIdempotencyKey())
        this.setData({ favorite: created })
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
