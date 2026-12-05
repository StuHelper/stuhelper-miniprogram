import { ApiError, isUncertain } from '@stuhelper/sdk/errors'
import { reviewFaqSlug } from '@stuhelper/sdk/legal'
import { Mutation } from '@stuhelper/sdk/mutation'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

const submitMutation = new Mutation()

Page({
  data: {
    ...pageLocaleData(),
    kind: 'course',
    targetId: '',
    title: '',
    body: '',
    scores: [1, 2, 3, 4, 5],
    ratings: {
      recommendation: 4,
      quality: 4,
      difficulty: 3,
      workload: 3,
      grading: 4,
    } as Record<string, number>,
    ratingEntries: [] as Array<{ key: string; label: string; value: number }>,
    submitting: false,
    uncertain: false,
    faqRequired: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    submitMutation.reset()
    this.setData({
      kind: query.kind || 'course',
      targetId: query.targetId ? decodeURIComponent(query.targetId) : '',
    })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({
      ...loc,
      ratingEntries: this.buildRatingEntries(loc.t, this.data.ratings),
    })
    wx.setNavigationBarTitle({ title: loc.t.academic.writeReview })
  },

  buildRatingEntries(t: ReturnType<typeof pageLocaleData>['t'], ratings: Record<string, number>) {
    return [
      { key: 'recommendation', label: t.academic.dimRecommendation, value: ratings.recommendation ?? 4 },
      { key: 'quality', label: t.academic.dimQuality, value: ratings.quality ?? 4 },
      { key: 'difficulty', label: t.academic.dimDifficulty, value: ratings.difficulty ?? 3 },
      { key: 'workload', label: t.academic.dimWorkload, value: ratings.workload ?? 3 },
      { key: 'grading', label: t.academic.dimGrading, value: ratings.grading ?? 4 },
    ]
  },

  onTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ title: e.detail.value })
  },

  onBodyInput(e: WechatMiniprogram.Input) {
    this.setData({ body: e.detail.value })
  },

  onPickScore(e: WechatMiniprogram.TouchEvent) {
    const dim = e.currentTarget.dataset.dim as string
    const score = Number(e.currentTarget.dataset.score)
    const ratings = { ...this.data.ratings, [dim]: score }
    this.setData({
      ratings,
      ratingEntries: this.buildRatingEntries(this.data.t, ratings),
    })
  },

  onReadFaq() {
    wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(reviewFaqSlug)}` })
  },

  async onSubmit() {
    if (this.data.submitting) return
    const body = this.data.body.trim()
    if (!body) {
      this.setData({ error: this.data.t.academic.reviewBody })
      return
    }
    this.setData({ submitting: true, error: '', faqRequired: false })
    const rt = getRuntime()
    const payload = {
      kind: this.data.kind,
      target_id: this.data.targetId,
      title: this.data.title.trim() || undefined,
      body,
      ratings: this.data.ratings,
    }
    try {
      await submitMutation.run(`POST /api/v1/reviews:${this.data.targetId}`, payload, (snap, key) =>
        rt.academic.publish(snap, key),
      )
      this.setData({ uncertain: false })
      wx.navigateBack()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'review_faq_confirmation_required') {
        this.setData({ faqRequired: true })
      } else {
        this.setData({
          uncertain: isUncertain(error),
          error: this.data.t.app.unavailable,
        })
      }
    } finally {
      this.setData({ submitting: false })
    }
  },
})
