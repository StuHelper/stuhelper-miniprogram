import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { onLocaleReady, pageLocaleData, type Messages } from '../../i18n/index'
import { formatGuardErrorMessage } from '../../services/guard'
import { normalizeOwnSchedule, type NormalizedLesson } from '../../services/mappers'
import { getRuntime } from '../../services/runtime'

interface TermOption {
  id: string
  name: string
}

function buildWeekdayTabs(t: Messages) {
  return [
    { day: 1, label: t.schedule.mon },
    { day: 2, label: t.schedule.tue },
    { day: 3, label: t.schedule.wed },
    { day: 4, label: t.schedule.thu },
    { day: 5, label: t.schedule.fri },
  ]
}

let scheduleReqSeq = 0
let scheduleController: AbortController | undefined
let scheduleUnsubLocale: (() => void) | undefined

Page({
  data: {
    ...pageLocaleData(),
    sessionState: 'loading',
    terms: [] as TermOption[],
    selectedTermId: '',
    selectedDay: 0,
    weekdays: buildWeekdayTabs(pageLocaleData().t),
    allLessons: [] as NormalizedLesson[],
    visibleLessons: [] as NormalizedLesson[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({
      ...loc,
      weekdays: buildWeekdayTabs(loc.t),
    })
    wx.setNavigationBarTitle({ title: loc.t.schedule.title })
    scheduleUnsubLocale?.()
    scheduleUnsubLocale = onLocaleReady(() => {
      const updated = pageLocaleData()
      this.setData({ ...updated, weekdays: buildWeekdayTabs(updated.t) })
      wx.setNavigationBarTitle({ title: updated.t.schedule.title })
      void this.loadSchedule()
    })
    void this.loadSchedule()
  },

  onHide() {
    scheduleUnsubLocale?.()
    scheduleUnsubLocale = undefined
    scheduleController?.abort()
    scheduleController = undefined
  },

  onUnload() {
    scheduleUnsubLocale?.()
    scheduleUnsubLocale = undefined
    scheduleController?.abort()
    scheduleController = undefined
  },

  onSignIn() {
    wx.navigateTo({ url: '/pages/auth/login/index' })
  },

  onReload() {
    void this.loadSchedule()
  },

  onSelectTerm(e: WechatMiniprogram.TouchEvent) {
    const id = (e.currentTarget.dataset.term ?? e.currentTarget.dataset.id) as string | undefined
    if (!id || id === this.data.selectedTermId) return
    this.setData({ selectedTermId: id })
    void this.fetchTerm(id)
  },

  onSelectDay(e: WechatMiniprogram.TouchEvent) {
    const day = Number(e.currentTarget.dataset.day)
    const visibleLessons = day === 0
      ? this.data.allLessons
      : this.data.allLessons.filter((item) => item.weekday === day)
    this.setData({ selectedDay: day, visibleLessons })
  },

  onOpenCourse(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(id)}` })
  },

  async loadSchedule() {
    const rt = getRuntime()
    scheduleController?.abort()
    const controller = new AbortController()
    scheduleController = controller
    const reqId = ++scheduleReqSeq

    if (rt.session.state.state === 'loading') await rt.session.reload()
    if (reqId !== scheduleReqSeq) return

    const startEpoch = rt.getScopeEpoch()
    const capStatus = await rt.ensureCapabilities()
    if (reqId !== scheduleReqSeq || rt.getScopeEpoch() !== startEpoch) return

    const loc = pageLocaleData()
    const state = rt.session.state.state
    this.setData({ sessionState: state })
    if (capStatus === 'error') {
      this.setData({ terms: [], allLessons: [], visibleLessons: [], error: loc.t.app.unavailable })
      return
    }
    if (!rt.hasCapability('catalog.enrollments')) {
      this.setData({ terms: [], allLessons: [], visibleLessons: [], error: loc.t.app.moduleDisabled })
      return
    }
    if (state !== 'member') {
      this.setData({ terms: [], allLessons: [], visibleLessons: [], error: loc.t.app.loginRequired })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const enrollments = await rt.fetchScoped(
        queryKeys.catalog.enrollments(rt.scope()),
        (signal) => rt.academic.myEnrollments(signal),
        staleTimes.directory,
        controller.signal,
      )
      if (reqId !== scheduleReqSeq || rt.getScopeEpoch() !== startEpoch) return
      const termMap = new Map<string, string>()
      for (const e of enrollments) {
        if (e.term_id && !termMap.has(e.term_id)) {
          termMap.set(e.term_id, e.term_name || e.term_id)
        }
      }
      const terms = [...termMap.entries()].map(([id, name]) => ({ id, name }))
      const selected = this.data.selectedTermId && termMap.has(this.data.selectedTermId)
        ? this.data.selectedTermId
        : (terms[0]?.id ?? '')
      this.setData({ terms, selectedTermId: selected })
      if (selected) {
        await this.fetchTerm(selected)
      } else {
        this.setData({ allLessons: [], visibleLessons: [] })
      }
    } catch (error) {
      if (reqId !== scheduleReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ terms: [], allLessons: [], visibleLessons: [], error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (reqId === scheduleReqSeq) {
        this.setData({ loading: false })
      }
    }
  },

  async fetchTerm(termId: string) {
    const rt = getRuntime()
    scheduleController?.abort()
    const controller = new AbortController()
    scheduleController = controller
    const reqId = ++scheduleReqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const entries = await rt.fetchScoped(
        queryKeys.catalog.schedule(rt.scope(), { termId }),
        (signal) => rt.academic.mySchedule(termId, signal),
        staleTimes.feed,
        controller.signal,
      )
      if (reqId !== scheduleReqSeq || rt.getScopeEpoch() !== startEpoch) return
      const loc = pageLocaleData().t
      const flat = normalizeOwnSchedule(entries, loc)
      const day = this.data.selectedDay
      this.setData({
        allLessons: flat,
        visibleLessons: day === 0 ? flat : flat.filter((item) => item.weekday === day),
      })
    } catch (error) {
      if (reqId !== scheduleReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ allLessons: [], visibleLessons: [], error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (reqId === scheduleReqSeq) {
        this.setData({ loading: false })
      }
    }
  },
})
