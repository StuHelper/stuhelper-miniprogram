import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  attendanceMethods,
  attendanceStages,
  createCommunityClient,
  formatAttendanceSummary,
  isCommunityWriteEnabled,
  normalizeAttendanceStages,
  sanitizeQrPayload,
  type BoyaAttendanceMethod,
  type BoyaAttendanceStage,
  type BoyaAttendanceTag,
  type BoyaMaterialInput,
  type BoyaQrAttachment,
} from '../../../services/community'
import { formatGuardErrorMessage } from '../../../services/guard'
import {
  readBoundedImageForQrDecode,
  uploadCommunityMedia,
} from '../../../services/media'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

type SlotName = 'check_in' | 'check_out'

interface BoyaSubmitState {
  courseId: string
  submitting: boolean
  idempotencyKey: string
  unloaded: boolean
  slotSeq: Record<SlotName, number>
}

const submitStates = new WeakMap<object, BoyaSubmitState>()

function stateOf(page: object): BoyaSubmitState {
  let st = submitStates.get(page)
  if (!st) {
    st = {
      courseId: '',
      submitting: false,
      idempotencyKey: '',
      unloaded: false,
      slotSeq: { check_in: 0, check_out: 0 },
    }
    submitStates.set(page, st)
  }
  return st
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

Page({
  data: {
    ...pageLocaleData(),
    canWrite: true,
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
    checkInImageId: '',
    checkInImagePreview: '',
    checkOutQr: '',
    checkOutImageId: '',
    checkOutImagePreview: '',
    anonymous: false,
    previewSummary: '',
    submitting: false,
    busyCheckIn: false,
    busyCheckOut: false,
    error: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    stateOf(this).courseId = safeDecodeURIComponent(options.id ?? '')
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({ ...loc })
    wx.setNavigationBarTitle({ title: loc.t.community.boya.submitTitle })
    this.updatePreview()
    void this.checkAccess()
  },

  onUnload() {
    const st = stateOf(this)
    st.unloaded = true
    st.slotSeq.check_in += 1
    st.slotSeq.check_out += 1
  },

  async checkAccess() {
    const st = stateOf(this)
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (st.unloaded) return
    const capStatus = await rt.ensureCapabilities()
    if (st.unloaded) return
    if (capStatus === 'error') {
      this.setData({ canWrite: false, error: this.data.t.app.unavailable })
      return
    }
    const canWrite = isCommunityWriteEnabled(rt.capabilities)
    this.setData({
      canWrite,
      error: canWrite ? '' : this.data.t.account.communityDisabledHint,
    })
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
    const st = stateOf(this)
    st.idempotencyKey = ''
    const next = !this.data.selectedMethods[method]
    const selectedMethods = { ...this.data.selectedMethods, [method]: next }
    const stagesByMethod = { ...this.data.stagesByMethod }
    const patch: Record<string, unknown> = {
      selectedMethods,
      stagesByMethod,
      error: '',
    }
    if (!next) {
      stagesByMethod[method] = []
      if (method === 'qr') {
        st.slotSeq.check_in += 1
        st.slotSeq.check_out += 1
        patch.qrLocation = 'unknown'
        patch.checkInQr = ''
        patch.checkInImageId = ''
        patch.checkInImagePreview = ''
        patch.checkOutQr = ''
        patch.checkOutImageId = ''
        patch.checkOutImagePreview = ''
        patch.busyCheckIn = false
        patch.busyCheckOut = false
      }
    } else if (method === 'self') {
      stagesByMethod.self = ['check_in', 'check_out']
    }
    patch.stageFlags = buildStageFlags(stagesByMethod)
    this.setData(patch)
    this.updatePreview()
  },

  onToggleStage(e: WechatMiniprogram.TouchEvent) {
    const method = String(e.currentTarget.dataset.method ?? '') as BoyaAttendanceMethod
    const stage = String(e.currentTarget.dataset.stage ?? '') as BoyaAttendanceStage
    if (!attendanceMethods.includes(method) || !attendanceStages.includes(stage)) return
    const st = stateOf(this)
    st.idempotencyKey = ''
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
      st.slotSeq[stage] += 1
      if (stage === 'check_in') {
        patch.checkInQr = ''
        patch.checkInImageId = ''
        patch.checkInImagePreview = ''
        patch.busyCheckIn = false
      } else {
        patch.checkOutQr = ''
        patch.checkOutImageId = ''
        patch.checkOutImagePreview = ''
        patch.busyCheckOut = false
      }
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
    const slot: SlotName = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    wx.scanCode({
      scanType: ['qrCode', 'wxCode'],
      success: (res) => {
        const clean = sanitizeQrPayload(res.result ?? '')
        if (!clean) {
          wx.showToast({ title: this.data.t.community.boya.qrNotMatched, icon: 'none' })
          return
        }
        const st = stateOf(this)
        st.idempotencyKey = ''
        st.slotSeq[slot] += 1
        this.setData(
          slot === 'check_in'
            ? { checkInQr: clean, checkInImageId: '', checkInImagePreview: '' }
            : { checkOutQr: clean, checkOutImageId: '', checkOutImagePreview: '' },
        )
        wx.showToast({ title: this.data.t.community.boya.qrDecoded, icon: 'none' })
      },
    })
  },

  onDecodeFromPhoto(e: WechatMiniprogram.TouchEvent) {
    const slot: SlotName = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    const isBusy = slot === 'check_in' ? this.data.busyCheckIn : this.data.busyCheckOut
    if (isBusy) return
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const tempFilePath = res.tempFiles?.[0]?.tempFilePath
        if (!tempFilePath) return
        void this.decodeOrUploadPhoto(slot, tempFilePath, true)
      },
    })
  },

  onUploadPhotoOnly(e: WechatMiniprogram.TouchEvent) {
    const slot: SlotName = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    const isBusy = slot === 'check_in' ? this.data.busyCheckIn : this.data.busyCheckOut
    if (isBusy) return
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const tempFilePath = res.tempFiles?.[0]?.tempFilePath
        if (!tempFilePath) return
        void this.decodeOrUploadPhoto(slot, tempFilePath, false)
      },
    })
  },

  async decodeOrUploadPhoto(slot: SlotName, tempFilePath: string, tryDecodeFirst: boolean) {
    const st = stateOf(this)
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    const client = createCommunityClient(rt)
    if (!client) {
      this.setData({ error: this.data.t.app.loginRequired })
      return
    }
    const seq = ++st.slotSeq[slot]
    const isStale = () => st.unloaded || seq !== st.slotSeq[slot] || rt.getScopeEpoch() !== startEpoch
    this.setData(slot === 'check_in' ? { busyCheckIn: true, error: '' } : { busyCheckOut: true, error: '' })
    try {
      let uploadPath = tempFilePath
      if (tryDecodeFirst) {
        try {
          const bounded = await readBoundedImageForQrDecode(tempFilePath)
          if (isStale()) return
          uploadPath = bounded.filePath
          const res = await client.decodeBoyaQrCode(bounded.bytes, bounded.contentType)
          if (isStale()) return
          const clean = res.matched && res.qr_payload ? sanitizeQrPayload(res.qr_payload) : null
          if (clean) {
            st.idempotencyKey = ''
            this.setData(
              slot === 'check_in'
                ? { checkInQr: clean, checkInImageId: '', checkInImagePreview: '' }
                : { checkOutQr: clean, checkOutImageId: '', checkOutImagePreview: '' },
            )
            wx.showToast({ title: this.data.t.community.boya.qrDecoded, icon: 'none' })
            return
          }
        } catch {
          // If server QR decoding does not match (e.g. WeChat mini-program code), fall back to uploading the image.
          if (isStale()) return
        }
      }
      const versionId = await uploadCommunityMedia(rt, uploadPath, 'boya_material_image')
      if (isStale()) return
      st.idempotencyKey = ''
      this.setData(
        slot === 'check_in'
          ? { checkInQr: '', checkInImageId: versionId, checkInImagePreview: uploadPath }
          : { checkOutQr: '', checkOutImageId: versionId, checkOutImagePreview: uploadPath },
      )
      wx.showToast({ title: this.data.t.community.boya.imageUploaded, icon: 'none' })
    } catch (err) {
      if (!isStale()) {
        this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
      }
    } finally {
      if (seq === st.slotSeq[slot] && !st.unloaded) {
        this.setData(slot === 'check_in' ? { busyCheckIn: false } : { busyCheckOut: false })
      }
    }
  },

  onClearSlot(e: WechatMiniprogram.TouchEvent) {
    const slot: SlotName = e.currentTarget.dataset.slot === 'check_out' ? 'check_out' : 'check_in'
    const st = stateOf(this)
    st.idempotencyKey = ''
    st.slotSeq[slot] += 1
    this.setData(
      slot === 'check_in'
        ? { checkInQr: '', checkInImageId: '', checkInImagePreview: '', busyCheckIn: false }
        : { checkOutQr: '', checkOutImageId: '', checkOutImagePreview: '', busyCheckOut: false },
    )
  },

  onToggleAnonymous(e: WechatMiniprogram.SwitchChange) {
    stateOf(this).idempotencyKey = ''
    this.setData({ anonymous: Boolean(e.detail.value) })
  },

  buildSlotAttachment(slot: SlotName): BoyaQrAttachment | undefined {
    if (!this.data.selectedMethods.qr || !this.data.stagesByMethod.qr.includes(slot)) {
      return undefined
    }
    if (slot === 'check_in') {
      if (this.data.checkInQr) return { qr_payload: this.data.checkInQr }
      if (this.data.checkInImageId) return { image: this.data.checkInImageId }
      return undefined
    }
    if (this.data.checkOutQr) return { qr_payload: this.data.checkOutQr }
    if (this.data.checkOutImageId) return { image: this.data.checkOutImageId }
    return undefined
  },

  async onSubmit() {
    const st = stateOf(this)
    if (st.submitting || this.data.busyCheckIn || this.data.busyCheckOut || !st.courseId || !this.data.canWrite) return
    const tags = this.buildDraftTags()
    if (!tags.length) {
      this.setData({ error: this.data.t.community.boya.methodRequired })
      return
    }
    if (tags.some((tag) => tag.stages.length === 0)) {
      this.setData({ error: this.data.t.community.boya.stageRequired })
      return
    }
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    const client = createCommunityClient(rt)
    if (!client) {
      this.setData({ error: this.data.t.app.loginRequired })
      return
    }
    const checkInAttachment = this.buildSlotAttachment('check_in')
    const checkOutAttachment = this.buildSlotAttachment('check_out')
    const payload: BoyaMaterialInput = {
      attendance_tags: tags,
      ...(checkInAttachment ? { check_in_attachment: checkInAttachment } : {}),
      ...(checkOutAttachment ? { check_out_attachment: checkOutAttachment } : {}),
      anonymous: this.data.anonymous,
    }
    st.submitting = true
    if (!st.idempotencyKey) st.idempotencyKey = createIdempotencyKey()
    this.setData({ submitting: true, error: '' })
    try {
      const receipt = await client.createBoyaMaterial(st.courseId, payload, st.idempotencyKey)
      st.idempotencyKey = ''
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourse(rt.scope(), st.courseId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaMaterials(rt.scope(), st.courseId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.boyaCourses(rt.scope()) })
      wx.showToast({
        title: receipt.state === 'pending_review'
          ? this.data.t.community.post.submittedReview
          : this.data.t.community.boya.submitted,
        icon: 'none',
      })
      wx.navigateBack()
    } catch (err) {
      this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
    } finally {
      st.submitting = false
      this.setData({ submitting: false })
    }
  },
})
