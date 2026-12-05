import type { OwnSchedule } from '@stuhelper/sdk/academic'
import { pageLocaleData } from '../../i18n/index'
import { getRuntime } from '../../services/runtime'

interface TermOption {
  id: string
  name: string
}

interface FlatLesson {
  key: string
  courseId: string
  courseName: string
  weekday: number
  dayLabel: string
  startTime: string
  sectionLabel: string
  location: string
  teacher: string
  toneClass: string
}

const dayLabels = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
const tones = ['', 'tone-orange', 'tone-purple', 'tone-green', 'tone-pink']

Page({
  data: {
    ...pageLocaleData(),
    sessionState: 'loading',
    terms: [] as TermOption[],
    selectedTermId: '',
    selectedDay: 0,
    weekdays: [
      { day: 1, label: '周一' },
      { day: 2, label: '周二' },
      { day: 3, label: '周三' },
      { day: 4, label: '周四' },
      { day: 5, label: '周五' },
    ],
    allLessons: [] as FlatLesson[],
    visibleLessons: [] as FlatLesson[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.schedule.title })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(2)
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
    if (rt.session.state.state === 'loading') await rt.session.reload()
    const state = rt.session.state.state
    this.setData({ sessionState: state })
    if (state !== 'member') {
      this.setData({ terms: [], allLessons: [], visibleLessons: [] })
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
        this.setData({ allLessons: [], visibleLessons: [] })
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
      const entries: OwnSchedule[] = await getRuntime().academic.mySchedule(termId)
      const flat: FlatLesson[] = []
      entries.forEach((entry, idx) => {
        const toneClass = tones[idx % tones.length] ?? ''
        const teacher = entry.teacher_names?.join('、') ?? ''
        entry.meetings.forEach((m, mIdx) => {
          flat.push({
            key: `${entry.id}-${m.weekday}-${mIdx}`,
            courseId: entry.course_id || entry.id,
            courseName: entry.course_name,
            weekday: m.weekday,
            dayLabel: dayLabels[m.weekday] || `周${m.weekday}`,
            startTime: m.start_time || `第${m.start_section || 1}节`,
            sectionLabel: m.start_section && m.end_section ? `${m.start_section}-${m.end_section}节` : '',
            location: m.location || '',
            teacher,
            toneClass,
          })
        })
      })
      flat.sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
      const day = this.data.selectedDay
      this.setData({
        allLessons: flat,
        visibleLessons: day === 0 ? flat : flat.filter((item) => item.weekday === day),
      })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
