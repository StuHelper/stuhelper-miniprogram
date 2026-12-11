import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  squareChannels,
  type CommunityChannel,
} from '../../../services/community'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface ComposeState {
  submitting: boolean
  idempotencyKey: string
}

const composeStates = new WeakMap<object, ComposeState>()

function stateOf(page: object): ComposeState {
  let st = composeStates.get(page)
  if (!st) {
    st = { submitting: false, idempotencyKey: '' }
    composeStates.set(page, st)
  }
  return st
}

Page({
  data: {
    ...pageLocaleData(),
    channels: squareChannels as readonly CommunityChannel[],
    channel: 'course' as CommunityChannel,
    title: '',
    body: '',
    anonymous: false,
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
  },

  onPickChannel(e: WechatMiniprogram.TouchEvent) {
    const raw = String(e.currentTarget.dataset.channel ?? '')
    if ((squareChannels as readonly string[]).includes(raw)) {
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

  async onSubmit() {
    const st = stateOf(this)
    if (st.submitting) return
    const title = this.data.title.trim()
    const body = this.data.body.trim()
    if (!title || !body) {
      this.setData({ error: this.data.t.community.post.requiredFields })
      return
    }
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) {
      this.setData({ error: this.data.t.app.loginRequired })
      return
    }
    st.submitting = true
    if (!st.idempotencyKey) st.idempotencyKey = createIdempotencyKey()
    this.setData({ submitting: true, error: '' })
    try {
      const receipt = await client.createPost({
        zone: 'square',
        channel: this.data.channel,
        title,
        body,
        anonymous: this.data.anonymous,
      }, st.idempotencyKey)
      st.idempotencyKey = ''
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
