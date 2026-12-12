import { communityByline, showClosedProfile } from '../../../services/closed-profile'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  formatAttendanceTag,
  formatCourseAttendance,
  isCommunityWriteEnabled,
  type BoyaCourse,
  type BoyaMaterial,
} from '../../../services/community'
import { formatShortDateTime } from '../../../services/date-time'
import {
  bindRateLimitCountdown,
  formatGuardErrorMessage,
  hasActiveGuardChallenge,
} from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'
import { parseBoyaRichDescription, type BoyaDescBlock } from '../boya-rich'

interface BoyaMaterialRow {
  id: string
  revision: number
  authorName: string
  isViewer: boolean
  timeText: string
  tags: string[]
  checkInPayload: string
  checkOutPayload: string
}

interface BoyaPageState {
  courseId: string
  reqSeq: number
  controller?: AbortController
  suspendedByGuard: boolean
  stopCooldown?: () => void
  rawCourse: BoyaCourse | null
  rawMaterials: BoyaMaterial[]
  descImages: string[]
}

const boyaStates = new WeakMap<object, BoyaPageState>()

function stateOf(page: object): BoyaPageState {
  let st = boyaStates.get(page)
  if (!st) {
    st = { courseId: '', reqSeq: 0, suspendedByGuard: false, rawCourse: null, rawMaterials: [], descImages: [] }
    boyaStates.set(page, st)
  }
  return st
}

Page({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    courseId: '',
    canWrite: false,
    loading: false,
    error: '',
    courseName: '',
    categoryName: '',
    campusName: '',
    collegeName: '',
    teacherName: '',
    location: '',
    timeText: '',
    selectEndText: '',
    maxCount: 0,
    homeworkRequirement: '',
    attendanceMode: 'none' as 'mutual_aid' | 'default' | 'none',
    attendanceSummary: '',
    descBlocks: [] as BoyaDescBlock[],
    materials: [] as BoyaMaterialRow[],
  },

  onLoad(options: Record<string, string | undefined>) {
    const courseId = safeDecodeURIComponent(options.id ?? '')
    stateOf(this).courseId = courseId
    this.setData({ courseId })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({ ...loc })
    wx.setNavigationBarTitle({ title: loc.t.community.boya.detailTitle })
    const st = stateOf(this)
    st.stopCooldown?.()
    st.stopCooldown = bindRateLimitCountdown(getRuntime().rateLimit, () => {})
    if (st.suspendedByGuard && st.controller) {
      st.suspendedByGuard = false
      return
    }
    void this.loadCourse()
  },

  onHide() {
    const st = stateOf(this)
    st.stopCooldown?.()
    st.stopCooldown = undefined
    if (hasActiveGuardChallenge()) {
      st.suspendedByGuard = true
      return
    }
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
  },

  onUnload() {
    const st = stateOf(this)
    st.controller?.abort()
    st.controller = undefined
    st.stopCooldown?.()
    st.stopCooldown = undefined
  },

  renderView() {
    const st = stateOf(this)
    const t = this.data.t
    const c = st.rawCourse
    const materials: BoyaMaterialRow[] = st.rawMaterials.map((m) => ({
      id: m.id,
      revision: m.revision,
      ...communityByline(m.author, t.common.anonymousStudent),
      isViewer: Boolean(m.author.is_viewer),
      timeText: formatShortDateTime(m.created_at),
      tags: (m.attendance_tags ?? []).map((tag) => formatAttendanceTag(tag, t)),
      checkInPayload: m.check_in_attachment?.qr_payload ?? '',
      checkOutPayload: m.check_out_attachment?.qr_payload ?? '',
    }))
    if (!c) {
      this.setData({ materials })
      return
    }
    const att = formatCourseAttendance(c, t)
    const parsed = parseBoyaRichDescription(c.description_html, c.description)
    st.descImages = parsed.images
    this.setData({
      courseName: c.course_name,
      categoryName: c.category_full_name || c.category_name || '',
      campusName: c.campus_name || '',
      collegeName: c.college_name || '',
      teacherName: c.teacher_name || '',
      location: c.location || '',
      timeText: [formatShortDateTime(c.start_at), formatShortDateTime(c.end_at)].filter(Boolean).join(' – '),
      selectEndText: formatShortDateTime(c.select_end_at),
      maxCount: c.max_count ?? 0,
      homeworkRequirement: c.homework_requirement || '',
      attendanceMode: att.mode,
      attendanceSummary: att.summary,
      descBlocks: parsed.blocks,
      materials,
    })
  },

  async loadCourse() {
    const st = stateOf(this)
    if (!st.courseId) return
    st.controller?.abort()
    const controller = new AbortController()
    st.controller = controller
    const seq = ++st.reqSeq
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ loading: true, error: '' })
    try {
      await rt.ensureCapabilities()
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      this.setData({ canWrite: isCommunityWriteEnabled(rt.capabilities) })
      const client = createCommunityClient(rt)
      if (!client) {
        this.setData({ loading: false, error: this.data.t.app.loginRequired })
        return
      }
      const [course, matPage] = await Promise.all([
        rt.fetchScoped(
          queryKeys.community.boyaCourse(rt.scope(), st.courseId),
          (signal) => client.getBoyaCourse(st.courseId, signal),
          staleTimes.feed,
          controller.signal,
        ),
        rt.fetchScoped(
          queryKeys.community.boyaMaterials(rt.scope(), st.courseId),
          (signal) => client.listBoyaMaterials(st.courseId, { limit: 50 }, signal),
          staleTimes.feed,
          controller.signal,
        ),
      ])
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      st.rawCourse = course
      st.rawMaterials = matPage.items
      this.setData({ loading: false })
      this.renderView()
    } catch (err) {
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      this.setData({ loading: false, error: formatGuardErrorMessage(err, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
    }
  },

  onOpenSubmit() {
    const id = stateOf(this).courseId
    if (!id) return
    wx.navigateTo({ url: `/packages/community/boya-submit/index?id=${encodeURIComponent(id)}` })
  },

  onPreviewDescImage(e: WechatMiniprogram.TouchEvent) {
    const src = String(e.currentTarget.dataset.src ?? '')
    const urls = stateOf(this).descImages
    if (!src) return
    wx.previewImage({ current: src, urls: urls.length ? urls : [src] })
  },

  onCopyPayload(e: WechatMiniprogram.TouchEvent) {
    const text = String(e.currentTarget.dataset.payload ?? '')
    if (!text) return
    wx.setClipboardData({ data: text })
  },

  onDeleteMaterial(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    const rev = Number(e.currentTarget.dataset.revision ?? 0)
    if (!id || !rev) return
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.boya.deleteMaterialConfirm,
      success: (res) => {
        if (!res.confirm) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          try {
            await client.deleteBoyaMaterial(id, rev, createIdempotencyKey())
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourse(rt.scope(), stateOf(this).courseId) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaMaterials(rt.scope(), stateOf(this).courseId) })
            await this.loadCourse()
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          }
        })()
      },
    })
  },
})
