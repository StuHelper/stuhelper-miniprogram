import { registerPage, pageAction, isVisible } from '../../../services/page'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  attendanceMethods,
  attendanceStages,
  createCommunityClient,
  formatAttendanceSummary,
  normalizeAttendanceStages,
  sanitizeQrPayload,
  type BoyaAttendanceMethod,
  type BoyaAttendanceStage,
  type BoyaAttendanceTag,
  type BoyaMaterialInput,
} from '../../../services/community'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface BoyaSubmitState {
  courseId: string
  submitting: boolean
  idempotencyKey: string
}

const submitStates = new WeakMap<object, BoyaSubmitState>()

function stateOf(page: object): BoyaSubmitState {
  let st = submitStates.get(page)
  if (!st) {
    st = { courseId: '', submitting: false, idempotencyKey: '' }
    submitStates.set(page, st)
  }
  return st
}

function guessImageContentType(filePath: string): string {
  const low = filePath.toLowerCase()
  if (low.endsWith('.png')) return 'image/png'
  if (low.endsWith('.webp')) return 'image/webp'
  if (low.endsWith('.gif')) return 'image/gif'
  return 'image/jpeg'
}

function buildStageFlags(
  stagesByMethod: Record<BoyaAttendanceMethod, BoyaAttendanceStage[]>,
): Record<BoyaAttendanceMethod, Record<BoyaAttendanceStage, boolean>> {
  const out = {} as Record<BoyaAttendanceMethod, Record<BoyaAttendanceStage, boolean>>
  for (const method of attendanceMethods) {
    const list = stagesByMethod[method] ?? []
    out[method] = {
      check_in: list.includes('check_in'),
      check_out: list.includes('check_out'),
    }
  }
  return out
}

registerPage({
  data: {
    ...pageLocaleData(),
    methods: attendanceMethods as readonly BoyaAttendanceMethod[],
    stages: attendanceStages as readonly BoyaAttendanceStage[],
    selectedMethods: { self: false, qr: false, signature: false, roll_call: false } as Record<BoyaAttendanceMethod, boolean>,
    stagesByMethod: {
      self: [] as BoyaAttendanceStage[],
      qr: [] as BoyaAttendanceStage[],
      signature: [] as BoyaAttendanceStage[],
      roll_call: [] as BoyaAttendanceStage[],
    } as Record<BoyaAttendanceMethod, BoyaAttendanceStage[]>,
    stageFlags: {
      self: { check_in: false, check_out: false },
      qr: { check_in: false, check_out: false },
      signature: { check_in: false, check_out: false },
      roll_call: { check_in: false, check_out: false },
    } as Record<BoyaAttendanceMethod, Record<BoyaAttendanceStage, boolean>>,
    qrLocation: 'unknown' as 'unknown' | 'yes' | 'no',
    checkInQr: '',
    checkOutQr: '',
    anonymous: false,
    previewSummary: '',
    submitting: false,
    decodingSlot: '',
    error: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    stateOf(this).courseId = safeDecodeURIComponent(options.id ?? '')
  },

  onScopeReset() {
    const st = stateOf(this)
    submitStates.set(this, { courseId: st.courseId, submitting: false, idempotencyKey: '' })
  },

  onLocaleChange() { this.updatePreview() },

  onShow() {
    this.updatePreview()
  },

  buildDraftTags(): BoyaAttendanceTag[] {
    const out: BoyaAttendanceTag[] = []
    for (const method of attendanceMethods) {
      if (!this.data.selectedMethods[method]) continue
      const stages = normalizeAttendanceStages(this.data.stagesByMethod[method])
      const tag: BoyaAttendanceTag = {
        method,
        stages,
        ...(method === 'qr' && this.data.qrLocation !== 'unknown' ? { has_location: this.data.qrLocation === 'yes' } : {}),
      }
      out.push(tag)
    }
    return out
  },

  updatePreview() {
    const tags = this.buildDraftTags()
    const summary = tags.length ? formatAttendanceSummary(tags, this.data.t) : this.data.t.community.attendance.none
    this.setData({ previewSummary: summary })
  },

  onToggleMethod(e: WechatMiniprogram.TouchEvent) {
    const method = String(e.currentTarget.dataset.method ?? '') as BoyaAttendanceMethod
    if (!attendanceMethods.includes(method)) return
    stateOf(this).idempotencyKey = ''
    const next = !this.data.selectedMethods[method]
    const selectedMethods = { ...this.data.selectedMethods, [method]: next }
    const stagesByMethod = { ...this.data.stagesByMethod }
    let checkInQr = this.data.checkInQr
    let checkOutQr = this.data.checkOutQr
    let qrLocation = this.data.qrLocation
    if (!next) {
      stagesByMethod[method] = []
      if (method === 'qr') {
        qrLocation = 'unknown'
        checkInQr = ''
        checkOutQr = ''
      }
    } else if (method === 'self') {
      stagesByMethod.self = ['check_in', 'check_out']
    }
    this.setData({
      selectedMethods,
      stagesByMethod,
      stageFlags: buildStageFlags(stagesByMethod),
      qrLocation,
      checkInQr,
      checkOutQr,
      error: '',
    })
    this.updatePreview()
  },

  onToggleStage(e: WechatMiniprogram.TouchEvent) {
    const method = String(e.currentTarget.dataset.method ?? '') as BoyaAttendanceMethod
    const stage = String(e.currentTarget.dataset.stage ?? '') as BoyaAttendanceStage
    if (!attendanceMethods.includes(method) || !attendanceStages.includes(stage)) return
    stateOf(this).idempotencyKey = ''
    const cur = this.data.stagesByMethod[method] ?? []
    const nextStages = cur.includes(stage)
      ? cur.filter((s) => s !== stage)
      : normalizeAttendanceStages([...cur, stage])
    const stagesByMethod = { ...this.data.stagesByMethod, [method]: nextStages }
    const patch: Record<string, unknown> = {
      stagesByMethod,
      stageFlags: buildStageFlags(stagesByMethod),
      error: '',
    }
    if (method === 'qr' && !nextStages.includes(stage)) {
      if (stage === 'check_in') patch.checkInQr = ''
      else patch.checkOutQr = ''
    }
    this.setData(patch)
    this.updatePreview()
  },

  onPickQrLocation(e: WechatMiniprogram.TouchEvent) {
    const val = String(e.currentTarget.dataset.loc ?? 'unknown')
    if (val !== 'unknown' && val !== 'yes' && val !== 'no') return
    stateOf(this).idempotencyKey = ''
    this.setData({ qrLocation: val })
    this.updatePreview()
  },

  onScanQr(e: WechatMiniprogram.TouchEvent) {
    const slot = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    const current = pageAction(this)
    wx.scanCode({
      scanType: ['qrCode'],
      success: (res) => {
        if (!current()) return
        const clean = sanitizeQrPayload(res.result ?? '')
        if (!clean) {
          wx.showToast({ title: this.data.t.community.boya.qrNotMatched, icon: 'none' })
          return
        }
        stateOf(this).idempotencyKey = ''
        this.setData(slot === 'check_in' ? { checkInQr: clean } : { checkOutQr: clean })
        wx.showToast({ title: this.data.t.community.boya.qrDecoded, icon: 'none' })
      },
    })
  },

  onDecodeFromPhoto(e: WechatMiniprogram.TouchEvent) {
    const slot = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    if (this.data.decodingSlot) return
    const current = pageAction(this)
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        if (!current()) return
        const tempFilePath = res.tempFiles?.[0]?.tempFilePath
        if (!tempFilePath) return
        void this.decodeImageViaServer(slot, tempFilePath)
      },
    })
  },

  async decodeImageViaServer(slot: 'check_in' | 'check_out', tempFilePath: string) {
    const current = pageAction(this)
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) return
    this.setData({ decodingSlot: slot, error: '' })
    try {
      const raw = wx.getFileSystemManager().readFileSync(tempFilePath)
      if (!(raw instanceof ArrayBuffer) || raw.byteLength === 0) {
        wx.showToast({ title: this.data.t.community.boya.qrNotMatched, icon: 'none' })
        return
      }
      const res = await client.decodeBoyaQrCode(new Uint8Array(raw), guessImageContentType(tempFilePath))
      if (!current()) return
      const clean = res.matched && res.qr_payload ? sanitizeQrPayload(res.qr_payload) : null
      if (!clean) {
        wx.showToast({ title: this.data.t.community.boya.qrNotMatched, icon: 'none' })
        return
      }
      stateOf(this).idempotencyKey = ''
      this.setData(slot === 'check_in' ? { checkInQr: clean } : { checkOutQr: clean })
      wx.showToast({ title: this.data.t.community.boya.qrDecoded, icon: 'none' })
    } catch (err) {
      if (current()) this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
    } finally {
      if (current()) this.setData({ decodingSlot: '' })
    }
  },

  onClearSlot(e: WechatMiniprogram.TouchEvent) {
    const slot = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    stateOf(this).idempotencyKey = ''
    this.setData(slot === 'check_in' ? { checkInQr: '' } : { checkOutQr: '' })
  },

  onToggleAnonymous(e: WechatMiniprogram.SwitchChange) {
    stateOf(this).idempotencyKey = ''
    this.setData({ anonymous: Boolean(e.detail.value) })
  },

  async onSubmit() {
    const st = stateOf(this)
    if (st.submitting || !st.courseId) return
    const tags = this.buildDraftTags()
    if (!tags.length) {
      this.setData({ error: this.data.t.community.boya.methodRequired })
      return
    }
    if (tags.some((tag) => tag.stages.length === 0)) {
      this.setData({ error: this.data.t.community.boya.stageRequired })
      return
    }
    const current = pageAction(this)
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) {
      this.setData({ error: this.data.t.app.loginRequired })
      return
    }
    const payload: BoyaMaterialInput = {
      attendance_tags: tags,
      ...(this.data.selectedMethods.qr && this.data.stagesByMethod.qr.includes('check_in') && this.data.checkInQr
        ? { check_in_attachment: { qr_payload: this.data.checkInQr } }
        : {}),
      ...(this.data.selectedMethods.qr && this.data.stagesByMethod.qr.includes('check_out') && this.data.checkOutQr
        ? { check_out_attachment: { qr_payload: this.data.checkOutQr } }
        : {}),
      anonymous: this.data.anonymous,
    }
    st.submitting = true
    if (!st.idempotencyKey) st.idempotencyKey = createIdempotencyKey()
    this.setData({ submitting: true, error: '' })
    try {
      await client.createBoyaMaterial(st.courseId, payload, st.idempotencyKey)
      if (!current()) return
      st.idempotencyKey = ''
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourse(rt.scope(), st.courseId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaMaterials(rt.scope(), st.courseId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourses(rt.scope()) })
      if (!isVisible(this)) return
      wx.showToast({ title: this.data.t.community.boya.submitted, icon: 'none' })
      wx.navigateBack()
    } catch (err) {
      if (current()) this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
    } finally {
      st.submitting = false
      if (current()) this.setData({ submitting: false })
    }
  },
}, { title: t => t.community.boya.submitTitle })
