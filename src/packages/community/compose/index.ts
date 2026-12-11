import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  isCommunityWriteEnabled,
  setPendingFeedChannel,
  squareChannels,
  type CommunityChannel,
} from '../../../services/community'
import { formatGuardErrorMessage } from '../../../services/guard'
import { uploadCommunityMedia } from '../../../services/media'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface UploadedPostImage {
  id: string
  previewPath: string
}

interface ComposeState {
  submitting: boolean
  uploading: boolean
  idempotencyKey: string
  unloaded: boolean
  uploadController?: AbortController
}

const composeStates = new WeakMap<object, ComposeState>()

function stateOf(page: object): ComposeState {
  let st = composeStates.get(page)
  if (!st) {
    st = { submitting: false, uploading: false, idempotencyKey: '', unloaded: false }
    composeStates.set(page, st)
  }
  return st
}

Page({
  data: {
    ...pageLocaleData(),
    canWrite: true,
    channels: squareChannels as readonly CommunityChannel[],
    channel: 'course' as CommunityChannel,
    title: '',
    body: '',
    anonymous: false,
    images: [] as UploadedPostImage[],
    uploading: false,
    submitting: false,
    error: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    const chRaw = safeDecodeURIComponent(options.channel ?? '')
    if ((squareChannels as readonly string[]).includes(chRaw)) {
      this.setData({ channel: chRaw as CommunityChannel })
    }
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({ ...loc })
    wx.setNavigationBarTitle({ title: loc.t.community.compose })
    void this.checkAccess()
  },

  onUnload() {
    const st = stateOf(this)
    st.unloaded = true
    st.uploadController?.abort()
    st.uploadController = undefined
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

  onPickChannel(e: WechatMiniprogram.TouchEvent) {
    const raw = String(e.currentTarget.dataset.channel ?? '')
    if ((squareChannels as readonly string[]).includes(raw)) {
      stateOf(this).idempotencyKey = ''
      this.setData({ channel: raw as CommunityChannel })
    }
  },

  onTitleInput(e: WechatMiniprogram.Input) {
    stateOf(this).idempotencyKey = ''
    this.setData({ title: e.detail.value, error: '' })
  },

  onBodyInput(e: WechatMiniprogram.Input) {
    stateOf(this).idempotencyKey = ''
    this.setData({ body: e.detail.value, error: '' })
  },

  onToggleAnonymous(e: WechatMiniprogram.SwitchChange) {
    stateOf(this).idempotencyKey = ''
    this.setData({ anonymous: Boolean(e.detail.value) })
  },

  onChooseImages() {
    const st = stateOf(this)
    if (st.uploading || st.submitting) return
    const remaining = Math.max(0, 9 - this.data.images.length)
    if (remaining <= 0) return
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const paths = (res.tempFiles ?? []).map((f) => f.tempFilePath).filter(Boolean)
        if (paths.length) void this.uploadSelectedImages(paths)
      },
    })
  },

  async uploadSelectedImages(paths: string[]) {
    const st = stateOf(this)
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    st.uploading = true
    const controller = new AbortController()
    st.uploadController = controller
    this.setData({ uploading: true, error: '' })
    try {
      const added: UploadedPostImage[] = []
      for (const filePath of paths) {
        if (st.unloaded || rt.getScopeEpoch() !== startEpoch) return
        const id = await uploadCommunityMedia(rt, filePath, 'community_post_image', controller.signal)
        if (st.unloaded || rt.getScopeEpoch() !== startEpoch) return
        added.push({ id, previewPath: filePath })
      }
      if (added.length) {
        st.idempotencyKey = ''
        this.setData({ images: [...this.data.images, ...added].slice(0, 9) })
      }
    } catch (err) {
      if (!st.unloaded && rt.getScopeEpoch() === startEpoch) {
        this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
      }
    } finally {
      if (st.uploadController === controller) st.uploadController = undefined
      st.uploading = false
      if (!st.unloaded) this.setData({ uploading: false })
    }
  },

  onRemoveImage(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.data.images.length) return
    stateOf(this).idempotencyKey = ''
    const next = this.data.images.slice()
    next.splice(idx, 1)
    this.setData({ images: next })
  },

  async onSubmit() {
    const st = stateOf(this)
    if (st.submitting || st.uploading || !this.data.canWrite) return
    const title = this.data.title.trim()
    const body = this.data.body.trim()
    if (!title || !body) {
      this.setData({ error: this.data.t.community.post.requiredFields })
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
    st.submitting = true
    if (!st.idempotencyKey) st.idempotencyKey = createIdempotencyKey()
    this.setData({ submitting: true, error: '' })
    try {
      const imageIds = this.data.images.map((item) => item.id)
      const receipt = await client.createPost({
        zone: 'square',
        channel: this.data.channel,
        title,
        body,
        anonymous: this.data.anonymous,
        ...(imageIds.length ? { images: imageIds } : {}),
      }, st.idempotencyKey)
      st.idempotencyKey = ''
      setPendingFeedChannel(this.data.channel)
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      wx.showToast({
        title: receipt.state === 'pending_review'
          ? this.data.t.community.post.submittedReview
          : this.data.t.community.post.published,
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
