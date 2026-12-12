import { registerPage, pageAction, isVisible } from '../../../services/page'
import type { ReviewInput } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError, isUncertain } from '@stuhelper/sdk/errors'
import { reviewFaqSlug } from '@stuhelper/sdk/legal'
import { createIdempotencyKey, Mutation } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface PendingFaqRetry {
  scopeEpoch: number
  principalId: string | null
  key: string
  payload: ReviewInput
}

function defaultRatings(): Record<string, number> {
  return {
    recommendation: 4,
    quality: 4,
    difficulty: 3,
    workload: 3,
    grading: 4,
  }
}

interface ComposeInstanceState {
  submitMutation: Mutation
  submitLocked: boolean
  pendingFaqRetry: PendingFaqRetry | null
  draftOwnerEpoch: number | null
  draftOwnerPrincipal: string | null
}

const instanceStates = new WeakMap<object, ComposeInstanceState>()

function stateFor(page: object): ComposeInstanceState {
  let state = instanceStates.get(page)
  if (!state) {
    state = {
      submitMutation: new Mutation(),
      submitLocked: false,
      pendingFaqRetry: null,
      draftOwnerEpoch: null,
      draftOwnerPrincipal: null,
    }
    instanceStates.set(page, state)
  }
  return state
}

registerPage({
  data: {
    ...pageLocaleData(),
    kind: 'course' as 'course' | 'mentor',
    targetId: '',
    title: '',
    body: '',
    signed: false,
    scores: [1, 2, 3, 4, 5],
    ratings: defaultRatings(),
    ratingEntries: [] as Array<{ key: string; label: string; value: number }>,
    submitting: false,
    uncertain: false,
    faqRequired: false,
    rateLimitSeconds: 0,
    error: '',
  },

  syncDraftOwner(): boolean {
    const rt = getRuntime()
    const st = stateFor(this)
    const scopeEpoch = rt.getScopeEpoch()
    const principalId = rt.scope().principalId ?? null
    if (st.draftOwnerEpoch === null) {
      st.draftOwnerEpoch = scopeEpoch
      st.draftOwnerPrincipal = principalId
      return false
    }
    if (st.draftOwnerEpoch === scopeEpoch && st.draftOwnerPrincipal === principalId) {
      return false
    }
    // Account or school scope changed: discard the entire previous draft so it can never be submitted under the new account.
    st.pendingFaqRetry = null
    st.submitMutation.reset()
    st.submitLocked = false
    st.draftOwnerEpoch = scopeEpoch
    st.draftOwnerPrincipal = principalId
    const freshRatings = defaultRatings()
    const loc = pageLocaleData()
    this.setData({
      title: '',
      body: '',
      signed: false,
      ratings: freshRatings,
      ratingEntries: this.buildRatingEntries(loc.t, freshRatings),
      submitting: false,
      uncertain: false,
      faqRequired: false,
      error: '',
    })
    return true
  },

  onLoad(query: Record<string, string | undefined>) {
    const rt = getRuntime()
    const st = stateFor(this)
    st.submitMutation.reset()
    st.submitLocked = false
    st.pendingFaqRetry = null
    st.draftOwnerEpoch = rt.getScopeEpoch()
    st.draftOwnerPrincipal = rt.scope().principalId ?? null
    const rawTarget = query.targetId || query.id || ''
    const rawKind = query.kind || 'course'
    const freshRatings = defaultRatings()
    const loc = pageLocaleData()
    this.setData({
      kind: rawKind === 'teacher' || rawKind === 'mentor' ? 'mentor' : 'course',
      targetId: safeDecodeURIComponent(rawTarget),
      title: '',
      body: '',
      signed: false,
      ratings: freshRatings,
      ratingEntries: this.buildRatingEntries(loc.t, freshRatings),
      faqRequired: false,
      uncertain: false,
      error: '',
    })
  },

  onShow() {
    const st = stateFor(this)
    this.syncDraftOwner()
    const loc = pageLocaleData()
    this.setData({
      ...loc,
      ratingEntries: this.buildRatingEntries(loc.t, this.data.ratings),
      faqRequired: Boolean(st.pendingFaqRetry),
      uncertain: st.submitMutation.uncertain,
    })
  },

  onScopeReset() {
    this.syncDraftOwner()
  },

  onLocaleChange() {
    this.setData({ ratingEntries: this.buildRatingEntries(this.data.t, this.data.ratings) })
  },

  onUnload() {
    const st = stateFor(this)
    st.submitLocked = false
    st.pendingFaqRetry = null
    st.submitMutation.reset()
    instanceStates.delete(this)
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

  onToggleSigned(e: WechatMiniprogram.SwitchChange) {
    this.setData({ signed: !!e.detail.value })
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
    wx.navigateTo({
      url: `/packages/account/legal/index?slug=${encodeURIComponent(reviewFaqSlug)}&confirm=1`,
    })
  },

  async onSubmit() {
    const st = stateFor(this)
    // Acquire synchronous lock BEFORE any await so rapid double taps can never dispatch two writes.
    if (st.submitLocked || this.data.submitting || this.data.rateLimitSeconds > 0) return

    const rt = getRuntime()
    if (this.syncDraftOwner()) {
      return
    }
    const current = pageAction(this)
    const startEpoch = rt.getScopeEpoch()
    const startPrincipal = rt.scope().principalId ?? null

    const title = this.data.title.trim()
    const body = this.data.body.trim()
    if (!st.pendingFaqRetry && !st.submitMutation.uncertain) {
      if (!title) {
        this.setData({ error: this.data.t.academic.reviewTitleRequired })
        return
      }
      if (!body) {
        this.setData({ error: this.data.t.academic.reviewBody })
        return
      }
    }

    st.submitLocked = true
    this.setData({ submitting: true, error: '', faqRequired: false })

    // Match provider `reviews.gen.ts` `Input` schema:
    // `kind` ('course' | 'mentor'), `target_id`, required `title`, `body`, 5-element `ratings` array, `signed` boolean.
    const freshPayload = {
      kind: this.data.kind,
      target_id: this.data.targetId,
      title,
      body,
      ratings: [
        this.data.ratings.recommendation ?? 4,
        this.data.ratings.quality ?? 4,
        this.data.ratings.difficulty ?? 3,
        this.data.ratings.workload ?? 3,
        this.data.ratings.grading ?? 4,
      ],
      signed: this.data.signed,
    } satisfies ReviewInput

    let usedKey = st.pendingFaqRetry?.key ?? ''
    let usedPayload: ReviewInput = st.pendingFaqRetry?.payload ?? freshPayload

    try {
      await rt.ensureCapabilities()
      if (!current() || rt.getScopeEpoch() !== startEpoch || rt.scope().principalId !== startPrincipal) return
      if (!rt.hasCapability(feature.reviewsWrite)) {
        this.setData({ error: this.data.t.app.moduleDisabled })
        return
      }

      if (st.pendingFaqRetry && JSON.stringify(st.pendingFaqRetry.payload) === JSON.stringify(freshPayload)) {
        const snap = st.pendingFaqRetry
        await rt.academic.publish(snap.payload, snap.key)
      } else {
        st.pendingFaqRetry = null
        await st.submitMutation.run(`reviews.publish:${this.data.targetId}`, freshPayload, (snap, key) => {
          usedKey = key
          usedPayload = snap
          return rt.academic.publish(snap, key)
        })
      }

      if (!current() || rt.getScopeEpoch() !== startEpoch || rt.scope().principalId !== startPrincipal) return
      st.pendingFaqRetry = null
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.reviews.all(rt.scope()) })
      if (!current() || !isVisible(this)) return
      this.setData({ uncertain: false })
      wx.showToast({ title: this.data.t.common.save, icon: 'success' })
      wx.navigateBack()
    } catch (error) {
      if (!current() || rt.getScopeEpoch() !== startEpoch || rt.scope().principalId !== startPrincipal) return
      if (
        error instanceof ApiError &&
        (error.code === 'review_faq_confirmation_required' || error.subcode === 'review_faq_confirmation_required')
      ) {
        // Preserve the original payload and idempotency key bound strictly to this account & epoch.
        st.pendingFaqRetry = {
          scopeEpoch: startEpoch,
          principalId: startPrincipal,
          key: usedKey || createIdempotencyKey(),
          payload: usedPayload,
        }
        this.setData({ faqRequired: true, uncertain: false })
      } else {
        this.setData({
          uncertain: isUncertain(error),
          error: formatGuardErrorMessage(error, rt.rateLimit),
        })
      }
    } finally {
      if (current()) {
        st.submitLocked = false
        this.setData({ submitting: false })
      }
    }
  },
}, { cooldown: true, title: t => t.academic.writeReview, preserve: ['targetId', 'kind'] })
