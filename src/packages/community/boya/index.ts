import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  formatAttendanceTag,
  formatCourseAttendance,
  formatShortDateTime,
  isCommunityFeedEnabled,
  isCommunityWriteEnabled,
  type BoyaCourse,
  type BoyaMaterial,
} from '../../../services/community'
import {
  bindRateLimitCountdown,
  formatGuardErrorMessage,
  hasActiveGuardChallenge,
  recordRateLimitOrFormatError,
} from '../../../services/guard'
import { downloadCommunityMedia } from '../../../services/media'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'
import { parseBoyaRichDescription, type BoyaDescBlock } from '../boya-rich'
import { renderQrPngFile } from '../qr-png'

interface BoyaMaterialRow {
  id: string
  revision: number
  authorName: string
  isViewer: boolean
  timeText: string
  tags: string[]
  checkInPayload: string
  checkInQrImage: string
  checkInImagePath: string
  checkOutPayload: string
  checkOutQrImage: string
  checkOutImagePath: string
}

interface BoyaPageState {
  courseId: string
  reqSeq: number
  controller?: AbortController
  suspendedByGuard: boolean
  stopCooldown?: () => void
  rawCourse: BoyaCourse | null
  rawMaterials: BoyaMaterial[]
  mediaPaths: Map<string, string>
  qrFilePaths: Map<string, string>
  descImages: string[]
  deletingMaterials: Set<string>
  reporting: boolean
}

const boyaStates = new WeakMap<object, BoyaPageState>()

function stateOf(page: object): BoyaPageState {
  let st = boyaStates.get(page)
  if (!st) {
    st = {
      courseId: '',
      reqSeq: 0,
      suspendedByGuard: false,
      rawCourse: null,
      rawMaterials: [],
      mediaPaths: new Map(),
      qrFilePaths: new Map(),
      descImages: [],
      deletingMaterials: new Set(),
      reporting: false,
    }
    boyaStates.set(page, st)
  }
  return st
}

Page({
  data: {
    ...pageLocaleData(),
    courseId: '',
    canWrite: false,
    loading: false,
    loadingMoreMaterials: false,
    error: '',
    rateLimitSeconds: 0,
    rateLimitText: '',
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
    materialsNextCursor: '',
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
    st.stopCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (rl) => {
      const sec = rl.retryAfterSeconds
      this.setData({
        rateLimitSeconds: sec,
        rateLimitText: sec > 0 ? this.data.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
    })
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
    st.mediaPaths.clear()
    st.qrFilePaths.clear()
  },

  ensureQrFile(payload: string | undefined): string {
    if (!payload) return ''
    const st = stateOf(this)
    const cached = st.qrFilePaths.get(payload)
    if (cached) return cached
    const generated = renderQrPngFile(payload)
    if (generated) st.qrFilePaths.set(payload, generated)
    return generated
  },

  renderView() {
    const st = stateOf(this)
    const t = this.data.t
    const c = st.rawCourse
    const materials: BoyaMaterialRow[] = st.rawMaterials.map((m) => {
      const checkInPayload = m.check_in_attachment?.qr_payload ?? ''
      const checkOutPayload = m.check_out_attachment?.qr_payload ?? ''
      const checkInImgRef = m.check_in_attachment?.image ?? ''
      const checkOutImgRef = m.check_out_attachment?.image ?? ''
      return {
        id: m.id,
        revision: m.revision,
        authorName: m.author.anonymous ? t.common.anonymousStudent : (m.author.display_name || t.common.anonymousStudent),
        isViewer: Boolean(m.author.is_viewer),
        timeText: formatShortDateTime(m.created_at),
        tags: (m.attendance_tags ?? []).map((tag) => formatAttendanceTag(tag, t)),
        checkInPayload,
        checkInQrImage: this.ensureQrFile(checkInPayload),
        checkInImagePath: checkInImgRef ? (st.mediaPaths.get(checkInImgRef) ?? '') : '',
        checkOutPayload,
        checkOutQrImage: this.ensureQrFile(checkOutPayload),
        checkOutImagePath: checkOutImgRef ? (st.mediaPaths.get(checkOutImgRef) ?? '') : '',
      }
    })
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

  hydrateMaterialImages(items: readonly BoyaMaterial[], seq: number, startEpoch: number, signal?: AbortSignal) {
    const st = stateOf(this)
    const rt = getRuntime()
    const refs: string[] = []
    for (const m of items) {
      for (const refId of [m.check_in_attachment?.image, m.check_out_attachment?.image]) {
        if (refId && !st.mediaPaths.has(refId) && !refs.includes(refId)) {
          refs.push(refId)
        }
      }
    }
    if (!refs.length) return
    void Promise.all(
      refs.map(async (refId) => {
        try {
          const localPath = await downloadCommunityMedia(rt, refId, signal)
          if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch() || signal?.aborted) return
          st.mediaPaths.set(refId, localPath)
        } catch {
          // Ignore individual image failures.
        }
      }),
    ).then(() => {
      if (seq === st.reqSeq && startEpoch === rt.getScopeEpoch() && !signal?.aborted) {
        this.renderView()
      }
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
    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading') {
        await rt.session.reload()
      }
      if (seq !== st.reqSeq) return
      const startEpoch = rt.getScopeEpoch()
      const capStatus = await rt.ensureCapabilities()
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      if (capStatus === 'error') {
        this.setData({ loading: false, error: this.data.t.app.unavailable })
        return
      }
      if (!isCommunityFeedEnabled(rt.capabilities)) {
        this.setData({ loading: false, error: this.data.t.account.communityDisabledHint })
        return
      }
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
          (signal) => client.listBoyaMaterials(st.courseId, { limit: 20 }, signal),
          staleTimes.feed,
          controller.signal,
        ),
      ])
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      st.rawCourse = course
      st.rawMaterials = matPage.items
      this.setData({ loading: false, materialsNextCursor: matPage.next_cursor ?? '' })
      this.renderView()
      this.hydrateMaterialImages(matPage.items, seq, startEpoch, controller.signal)
    } catch (err) {
      if (seq !== st.reqSeq) return
      this.setData({ loading: false, error: recordRateLimitOrFormatError(err, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
    }
  },

  async onLoadMoreMaterials() {
    const st = stateOf(this)
    const cursor = this.data.materialsNextCursor
    if (!cursor || this.data.loadingMoreMaterials || !st.courseId) return
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    const client = createCommunityClient(rt)
    if (!client) return
    const seq = st.reqSeq
    this.setData({ loadingMoreMaterials: true })
    try {
      const page = await rt.fetchScoped(
        queryKeys.community.boyaMaterials(rt.scope(), st.courseId, { cursor }),
        (signal) => client.listBoyaMaterials(st.courseId, { cursor, limit: 20 }, signal),
        staleTimes.feed,
      )
      if (seq !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
      st.rawMaterials = [...st.rawMaterials, ...page.items]
      this.setData({ materialsNextCursor: page.next_cursor ?? '' })
      this.renderView()
      this.hydrateMaterialImages(page.items, seq, startEpoch)
    } catch (err) {
      if (rt.getScopeEpoch() === startEpoch) {
        wx.showToast({ title: recordRateLimitOrFormatError(err, rt.rateLimit), icon: 'none' })
      }
    } finally {
      this.setData({ loadingMoreMaterials: false })
    }
  },

  onRetry() {
    void this.loadCourse()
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

  onPreviewAttachmentImage(e: WechatMiniprogram.TouchEvent) {
    const src = String(e.currentTarget.dataset.src ?? '')
    if (!src) return
    wx.previewImage({ current: src, urls: [src] })
  },

  onCopyPayload(e: WechatMiniprogram.TouchEvent) {
    const text = String(e.currentTarget.dataset.payload ?? '')
    if (!text) return
    wx.setClipboardData({ data: text })
  },

  onReportMaterial(e: WechatMiniprogram.TouchEvent) {
    const st = stateOf(this)
    const id = String(e.currentTarget.dataset.id ?? '')
    if (!id || st.reporting) return
    wx.showModal({
      title: this.data.t.community.post.report,
      editable: true,
      placeholderText: this.data.t.community.post.reportPrompt,
      success: (res) => {
        const reason = (res.content ?? '').trim()
        if (!res.confirm || !reason) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          st.reporting = true
          try {
            await client.reportBoyaMaterial(id, { category: 'other', reason }, createIdempotencyKey())
            wx.showToast({ title: this.data.t.community.post.reportSubmitted, icon: 'none' })
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          } finally {
            st.reporting = false
          }
        })()
      },
    })
  },

  onDeleteMaterial(e: WechatMiniprogram.TouchEvent) {
    const st = stateOf(this)
    const id = String(e.currentTarget.dataset.id ?? '')
    const rev = Number(e.currentTarget.dataset.revision ?? 0)
    if (!id || !rev || st.deletingMaterials.has(id)) return
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.boya.deleteMaterialConfirm,
      success: (res) => {
        if (!res.confirm || st.deletingMaterials.has(id)) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          st.deletingMaterials.add(id)
          try {
            await client.deleteBoyaMaterial(id, rev, createIdempotencyKey())
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourse(rt.scope(), st.courseId) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaMaterials(rt.scope(), st.courseId) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourses(rt.scope()) })
            await this.loadCourse()
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          } finally {
            st.deletingMaterials.delete(id)
          }
        })()
      },
    })
  },
})
