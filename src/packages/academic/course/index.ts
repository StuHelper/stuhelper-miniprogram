import { toggleFavorite } from '../../../services/favorite'
import { extClassOf } from '../../../services/resource-view'
import { formatShortDateTime } from '../../../services/date-time'
import { registerPage, beginRead, pageAction, isVisible } from '../../../services/page'
import { reviewByline, showClosedProfile } from '../../../services/closed-profile'
import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage, recordRateLimitOrFormatError } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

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


const voting = new WeakMap<object, Set<string>>()

registerPage({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    courseId: '',
    course: null as CatalogObject | null,
    recommendPercent: null as number | null,
    reviewCount: 0,
    dimBars: [] as DimBar[],
    resources: [] as CourseResourceRow[],
    reviews: [] as ReviewView[],
    savingFavorite: false,
    favorite: null as Favorite | null,
    reviewsEnabled: false,
    reviewsWriteEnabled: false,
    favoritesEnabled: false,
    rateLimitSeconds: 0,
    rateLimitText: '',
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string>) {
    const courseId = safeDecodeURIComponent(query.id)
    this.setData({ courseId })
  },

  onShow() {
    if (this.data.courseId) void this.loadCourse()
  },

  onLocaleChange() {
    const t = this.data.t.academic
    const labels: Record<string, string> = {
      recommendation: t.dimRecommendation, quality: t.dimQuality, difficulty: t.dimDifficulty,
      workload: t.dimWorkload, grading: t.dimGrading,
    }
    this.setData({ dimBars: this.data.dimBars.map(bar => ({ ...bar, label: labels[bar.key] ?? bar.label })) })
  },

  onReload() {
    if (this.data.rateLimitSeconds > 0) return
    if (this.data.courseId) void this.loadCourse()
  },

  async loadCourse() {
    const id = this.data.courseId
    const rt = getRuntime()
    const signal = beginRead(this)
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading' && rt.tokens.getToken()) await rt.session.reload()
      if (signal.aborted) return
      const capStatus = await rt.ensureCapabilities()
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      const loc = pageLocaleData()
      if (capStatus === 'error') {
        this.setData({ course: null, reviews: [], resources: [], error: loc.t.app.unavailable })
        return
      }
      const scope = rt.scope()
      const reviewsEnabled = rt.hasCapability(feature.reviews)
      const reviewsWriteEnabled = rt.hasCapability(feature.reviewsWrite)
      const resourcesEnabled = rt.hasCapability(feature.resources)
      const favoritesEnabled = rt.hasCapability(feature.favorites)
      this.setData({ reviewsEnabled, reviewsWriteEnabled, favoritesEnabled })

      const [course, summary, reviewPage, resPage] = await Promise.all([
        rt.fetchScoped(
          queryKeys.catalog.object(scope, id),
          (signal) => rt.academic.object(id, signal),
          staleTimes.detail,
          signal,
        ),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.summary(scope, 'course', id),
              () => rt.batchers.courseReviewSummaries.fetch(id),
              staleTimes.detail,
              signal,
            ).catch(() => null)
          : Promise.resolve(null),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.list(scope, { kind: 'course', target_id: id, limit: 20 }),
              (signal) => rt.academic.reviews({ kind: 'course', target_id: id, limit: 20 }, signal),
              staleTimes.feed,
              signal,
            )
          : Promise.resolve({ items: [] as ReviewView[], next: '' }),
        resourcesEnabled
          ? rt.fetchScoped(
              queryKeys.resources.list(scope, { course_id: id, limit: 10 }),
              (signal) => rt.resources.list({ course_id: id, limit: 10 }, signal),
              staleTimes.feed,
              signal,
            ).catch(() => ({ items: [], total: 0, next_cursor: '' }))
          : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
      ])
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return

      const t = pageLocaleData().t
      const dimLabels: Array<[string, string]> = [
        ['recommendation', t.academic.dimRecommendation],
        ['quality', t.academic.dimQuality],
        ['difficulty', t.academic.dimDifficulty],
        ['workload', t.academic.dimWorkload],
        ['grading', t.academic.dimGrading],
      ]
      const dimBars = dimLabels.flatMap(([key, label], index) => {
        const band = summary?.dimensions[index]
        if (!band?.level || band.ratio === undefined) return []
        return [{ key, label, val: String(band.level), pct: Math.round(band.ratio * 100) }]
      })
      const resources: CourseResourceRow[] = resPage.items.map((item) => {
        const ext = fileExtension(item.current?.file?.filename)
        const cat = localCategoryName(item.current?.category?.names, loc.locale)
        const size = formatBytes(item.current?.file?.size)
        return {
          id: item.id,
          title: item.current?.metadata.title || item.id,
          ext,
          extClass: extClassOf(ext),
          meta: [cat, size].filter(Boolean).join(' · '),
        }
      })
      const summaryRecRatio = summary?.dimensions[0]?.ratio
      const recommendPercent =
        typeof course.recommend_percent === 'number'
          ? course.recommend_percent
          : typeof summaryRecRatio === 'number'
            ? Math.round(summaryRecRatio * 100)
            : null
      const reviewCount =
        typeof course.review_count === 'number'
          ? course.review_count
          : typeof summary?.review_count === 'number'
            ? summary.review_count
            : reviewPage.items.length
      this.setData({
        course,
        recommendPercent,
        reviewCount,
        dimBars,
        resources,
        reviews: reviewPage.items.map(row => ({ ...row, ...reviewByline(row), published_at: formatShortDateTime(row.published_at) })),
      })
      if (rt.session.state.state === 'member') {
        void rt.academic.recordRecentCourse(id).catch(() => {})
        if (favoritesEnabled) {
          const favMap = await rt.favorites.lookup('course', [id], signal).catch(() => new Map<string, Favorite>())
          if (!signal.aborted && rt.getScopeEpoch() === startEpoch) {
            this.setData({ favorite: favMap.get(id) ?? null })
          }
        }
      }
    } catch (error) {
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ course: null, reviews: [], resources: [], error: recordRateLimitOrFormatError(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) {
        this.setData({ loading: false })
      }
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

  onToggleFavorite() {
    return toggleFavorite(this, 'course', this.data.courseId)
  },

  async onUpvote(e: WechatMiniprogram.TouchEvent) {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    const reviewId = e.currentTarget.dataset.id as string | undefined
    const pending = voting.get(this) ?? new Set<string>()
    if (!reviewId || pending.has(reviewId)) return
    voting.set(this, pending)
    pending.add(reviewId)
    const current = pageAction(this)
    try {
      await rt.academic.vote(reviewId, 1, createIdempotencyKey())
      if (!current()) return
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.reviews.all(rt.scope()) })
      if (current() && isVisible(this)) void this.loadCourse()
    } catch (error) {
      if (current() && isVisible(this)) wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      pending.delete(reviewId)
    }
  },
}, { cooldown: true, title: t => t.academic.courseDetail, preserve: ['courseId'] })
