import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import { bindRateLimitCountdown, formatGuardErrorMessage, hasActiveGuardChallenge, recordRateLimitOrFormatError } from '../../../services/guard'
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

let courseReqSeq = 0
let courseController: AbortController | undefined
let courseSuspendedByGuard = false
let stopCourseCooldown: (() => void) | undefined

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
    reviewsEnabled: false,
    reviewsWriteEnabled: false,
    favoritesEnabled: false,
    rateLimitSeconds: 0,
    rateLimitText: '',
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string>) {
    const courseId = decodeURIComponent(query.id || '')
    this.setData({ courseId })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.academic.courseDetail })
    stopCourseCooldown?.()
    stopCourseCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (state) => {
      const sec = state.retryAfterSeconds
      this.setData({
        rateLimitSeconds: sec,
        rateLimitText: sec > 0 ? this.data.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
    })
    if (courseSuspendedByGuard && courseController) {
      courseSuspendedByGuard = false
      return
    }
    if (this.data.courseId) void this.loadCourse()
  },

  onHide() {
    stopCourseCooldown?.()
    stopCourseCooldown = undefined
    if (hasActiveGuardChallenge()) {
      courseSuspendedByGuard = true
      return
    }
    courseSuspendedByGuard = false
    courseController?.abort()
    courseController = undefined
  },

  onUnload() {
    courseSuspendedByGuard = false
    courseController?.abort()
    courseController = undefined
    stopCourseCooldown?.()
    stopCourseCooldown = undefined
  },

  onReload() {
    if (this.data.rateLimitSeconds > 0) return
    if (this.data.courseId) void this.loadCourse()
  },

  async loadCourse() {
    const id = this.data.courseId
    const rt = getRuntime()
    courseController?.abort()
    const controller = new AbortController()
    courseController = controller
    const reqId = ++courseReqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== courseReqSeq || rt.getScopeEpoch() !== startEpoch) return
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
          controller.signal,
        ),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.summary(scope, 'course', id),
              () => rt.batchers.courseReviewSummaries.fetch(id),
              staleTimes.detail,
              controller.signal,
            ).catch(() => null)
          : Promise.resolve(null),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.list(scope, { kind: 'course', target_id: id, limit: 20 }),
              (signal) => rt.academic.reviews({ kind: 'course', target_id: id, limit: 20 }, signal),
              staleTimes.feed,
              controller.signal,
            )
          : Promise.resolve({ items: [] as ReviewView[], next: '' }),
        resourcesEnabled
          ? rt.fetchScoped(
              queryKeys.resources.list(scope, { course_id: id, limit: 10 }),
              (signal) => rt.resources.list({ course_id: id, limit: 10 }, signal),
              staleTimes.feed,
              controller.signal,
            ).catch(() => ({ items: [], total: 0, next_cursor: '' }))
          : Promise.resolve({ items: [], total: 0, next_cursor: '' }),
      ])
      if (reqId !== courseReqSeq || rt.getScopeEpoch() !== startEpoch) return

      const rawDims = (course.dimensions ?? {}) as Record<string, number>
      const t = loc.t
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
      const summaryRecRatio = summary?.dimensions.find((d) => typeof d.ratio === 'number')?.ratio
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
        reviews: reviewPage.items,
      })
      if (rt.session.state.state === 'member') {
        void rt.academic.recordRecentCourse(id).catch(() => {})
        if (favoritesEnabled) {
          const favMap = await rt.favorites.lookup('course', [id], controller.signal).catch(() => new Map<string, Favorite>())
          if (reqId === courseReqSeq && rt.getScopeEpoch() === startEpoch) {
            this.setData({ favorite: favMap.get(id) ?? null })
          }
        }
      }
    } catch (error) {
      if (reqId !== courseReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ course: null, reviews: [], resources: [], error: recordRateLimitOrFormatError(error, rt.rateLimit) })
    } finally {
      if (courseController === controller) courseController = undefined
      if (reqId === courseReqSeq) {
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
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(rt.scope()) })
    } catch (error) {
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },

  async onUpvote(e: WechatMiniprogram.TouchEvent) {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    const reviewId = e.currentTarget.dataset.id as string | undefined
    if (!reviewId) return
    try {
      await rt.academic.vote(reviewId, 1, createIdempotencyKey())
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.reviews.all(rt.scope()) })
      void this.loadCourse()
    } catch (error) {
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },
})
