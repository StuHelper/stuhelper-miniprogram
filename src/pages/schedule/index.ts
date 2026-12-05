import type { OwnSchedule } from '@stuhelper/sdk/academic'
import { pageLocaleData } from '../../i18n/index'
import { getRuntime } from '../../services/runtime'

interface TermOption {
  id: string
  name: string
}

Page({
  data: {
    ...pageLocaleData(),
    sessionState: 'loading',
    terms: [] as TermOption[],
    selectedTermId: '',
    entries: [] as OwnSchedule[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.schedule.title })
    void this.loadSchedule()
  },

  onSignIn() {
    wx.navigateTo({ url: '/pages/auth/login/index' })
  },

  onReload() {
    void this.loadSchedule()
  },

  onSelectTerm(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id || id === this.data.selectedTermId) return
    this.setData({ selectedTermId: id })
    void this.fetchTerm(id)
  },

  async loadSchedule() {
    const rt = getRuntime()
    const state = rt.session.state.state
    this.setData({ sessionState: state })
    if (state !== 'member') {
      this.setData({ terms: [], entries: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const enrollments = await rt.academic.myEnrollments()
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
        this.setData({ entries: [] })
      }
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  async fetchTerm(termId: string) {
    this.setData({ loading: true, error: '' })
    try {
      const entries = await getRuntime().academic.mySchedule(termId)
      this.setData({ entries })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
