import { ApiError } from '@stuhelper/sdk/errors'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface NormalizedLegalDoc {
  slug: string
  title: string
  version: string
  effectiveDate: string
  digest: string
  locale: string
  html: string
  plainText: string
}

interface LegalPageState {
  readingTimer?: ReturnType<typeof setInterval>
}

const legalPageStates = new WeakMap<object, LegalPageState>()

function legalStateOf(page: object): LegalPageState {
  let state = legalPageStates.get(page)
  if (!state) {
    state = {}
    legalPageStates.set(page, state)
  }
  return state
}

function normalizeLegalDoc(raw: unknown, fallbackLocale: string): NormalizedLegalDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const html = typeof obj.html === 'string' ? obj.html : ''
  const plainText = !html
    ? (typeof obj.markdown === 'string' ? obj.markdown : (typeof obj.body === 'string' ? obj.body : ''))
    : ''
  return {
    slug: typeof obj.slug === 'string' ? obj.slug : '',
    title: typeof obj.title === 'string' ? obj.title : '',
    version: typeof obj.version === 'string' ? obj.version : '',
    effectiveDate:
      typeof obj.effective_date === 'string'
        ? obj.effective_date
        : (typeof obj.effective_at === 'string' ? obj.effective_at : ''),
    digest: typeof obj.digest === 'string' ? obj.digest : '',
    locale: typeof obj.locale === 'string' && obj.locale ? obj.locale : fallbackLocale,
    html,
    plainText,
  }
}

Page({
  data: {
    ...pageLocaleData(),
    slug: 'terms',
    confirmMode: false,
    doc: null as NormalizedLegalDoc | null,
    remainingSeconds: 0,
    scrolledToEnd: false,
    confirmButtonText: '',
    confirmed: false,
    confirming: false,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    const slug = safeDecodeURIComponent(query.slug) || 'terms'
    const confirmMode = query.confirm === '1'
    this.setData({ slug, confirmMode })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    void this.loadDocument()
  },

  onHide() {
    this.stopTimer()
  },

  onUnload() {
    this.stopTimer()
  },

  stopTimer() {
    const st = legalStateOf(this)
    if (st.readingTimer !== undefined) {
      clearInterval(st.readingTimer)
      st.readingTimer = undefined
    }
  },

  updateConfirmLabel(remainingSeconds: number, scrolledToEnd: boolean) {
    const t = this.data.t
    let confirmButtonText = t.legalConfirm.confirmButton
    if (remainingSeconds > 0) {
      confirmButtonText = t.legalConfirm.waitCountdown.replace('{seconds}', String(remainingSeconds))
    } else if (!scrolledToEnd) {
      confirmButtonText = t.legalConfirm.scrollToBottomHint
    }
    this.setData({ remainingSeconds, scrolledToEnd, confirmButtonText })
  },

  startCountdownUntil(availableAtIso: string | undefined) {
    this.stopTimer()
    const targetMs = availableAtIso ? Date.parse(availableAtIso) : NaN
    const computeRemaining = () =>
      Number.isFinite(targetMs) ? Math.max(0, Math.ceil((targetMs - Date.now()) / 1000)) : 0

    const initial = computeRemaining()
    this.updateConfirmLabel(initial, this.data.scrolledToEnd)
    if (initial <= 0) return

    const st = legalStateOf(this)
    st.readingTimer = setInterval(() => {
      const left = computeRemaining()
      this.updateConfirmLabel(left, this.data.scrolledToEnd)
      if (left <= 0) this.stopTimer()
    }, 1000)
  },

  onReachBottom() {
    if (this.data.confirmMode && !this.data.scrolledToEnd) {
      this.updateConfirmLabel(this.data.remainingSeconds, true)
    }
  },

  onScrollToLower() {
    if (this.data.confirmMode && !this.data.scrolledToEnd) {
      this.updateConfirmLabel(this.data.remainingSeconds, true)
    }
  },

  measureShortContentVisibility() {
    if (!this.data.confirmMode || this.data.scrolledToEnd) return
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return
    try {
      const q = wx.createSelectorQuery().in(this)
      q.select('#doc-scroll').boundingClientRect()
      q.select('#doc-content').boundingClientRect()
      q.exec((rects: Array<{ height?: number } | null>) => {
        const containerH = rects?.[0]?.height
        const contentH = rects?.[1]?.height
        if (typeof containerH === 'number' && typeof contentH === 'number' && containerH > 0 && contentH <= containerH + 4) {
          this.updateConfirmLabel(this.data.remainingSeconds, true)
        }
      })
    } catch {
      // Fall back to explicit scrolltolower event.
    }
  },

  async loadDocument() {
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ loading: true, error: '', scrolledToEnd: false })
    try {
      if (this.data.confirmMode && rt.session.state.state === 'member') {
        const status = (await rt.legal.readingStatus(this.data.slug, this.data.locale)) as unknown as Record<string, unknown>
        if (rt.getScopeEpoch() !== startEpoch) return
        if (status.required === false) {
          const fallback = status.document
            ? normalizeLegalDoc(status.document, this.data.locale)
            : normalizeLegalDoc(await rt.legal.current(this.data.slug, this.data.locale), this.data.locale)
          if (rt.getScopeEpoch() !== startEpoch) return
          if (fallback?.title) wx.setNavigationBarTitle({ title: fallback.title })
          this.setData({ doc: fallback, confirmed: true, remainingSeconds: 0, scrolledToEnd: true })
          return
        }

        // Start server reading timer and render the EXACT document returned by the reading attempt.
        const attempt = (await rt.legal.startReading(this.data.slug, this.data.locale)) as unknown as Record<string, unknown>
        if (rt.getScopeEpoch() !== startEpoch) return
        const attemptDoc = normalizeLegalDoc(attempt.document ?? status.document, this.data.locale)
        if (!attemptDoc) throw new Error('missing_document')
        if (attemptDoc.title) wx.setNavigationBarTitle({ title: attemptDoc.title })
        this.setData({ doc: attemptDoc, confirmed: false }, () => {
          this.measureShortContentVisibility()
        })
        this.startCountdownUntil(typeof attempt.available_at === 'string' ? attempt.available_at : undefined)
        return
      }

      const current = await rt.legal.current(this.data.slug, this.data.locale)
      if (rt.getScopeEpoch() !== startEpoch) return
      const doc = normalizeLegalDoc(current, this.data.locale)
      if (doc?.title) wx.setNavigationBarTitle({ title: doc.title })
      this.setData({ doc })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      this.setData({ loading: false })
    }
  },

  async onConfirmReading() {
    const doc = this.data.doc
    if (
      this.data.confirming ||
      this.data.remainingSeconds > 0 ||
      !this.data.scrolledToEnd ||
      !doc ||
      !doc.version ||
      !doc.digest
    ) {
      return
    }
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ confirming: true })
    try {
      await rt.legal.confirmReading(this.data.slug, {
        version: doc.version,
        locale: doc.locale || this.data.locale,
        digest: doc.digest,
        scrolled_to_end: true,
      })
      if (rt.getScopeEpoch() !== startEpoch) return
      this.setData({ confirmed: true })
      wx.showToast({ title: this.data.t.legalConfirm.confirmed, icon: 'success' })
      setTimeout(() => wx.navigateBack(), 400)
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      if (
        error instanceof ApiError &&
        (error.code === 'reading_version_changed' || error.subcode === 'reading_version_changed')
      ) {
        wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
        this.setData({ confirming: false })
        await this.loadDocument()
        return
      }
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      this.setData({ confirming: false })
    }
  },
})
