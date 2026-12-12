import { registerPage, isVisible } from '../../../services/page'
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
  owner: string
  pending?: { fingerprint: string; key: string }
}

const composeStates = new WeakMap<object, ComposeState>()

function owner() {
  const rt = getRuntime()
  return JSON.stringify([rt.getScopeEpoch(), rt.scope().principalId, rt.getSchoolId()])
}

function stateOf(page: object): ComposeState {
  let st = composeStates.get(page)
  if (!st) {
    st = { submitting: false, owner: owner() }
    composeStates.set(page, st)
  }
  return st
}

registerPage({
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
    stateOf(this)
    const chRaw = safeDecodeURIComponent(options.channel ?? '')
    if ((squareChannels as readonly string[]).includes(chRaw)) {
      this.setData({ channel: chRaw as CommunityChannel })
    }
  },

  clearStaleDraft() {
    if (stateOf(this).owner === owner()) return false
    composeStates.delete(this)
    this.setData({ title: '', body: '', anonymous: false, submitting: false, error: '' })
    return true
  },

  onScopeReset() { composeStates.delete(this) },

  onUnload() {
    composeStates.delete(this)
  },

  onShow() {
    this.clearStaleDraft()
  },

  onPickChannel(e: WechatMiniprogram.TouchEvent) {
    if (this.data.submitting) return
    const raw = String(e.currentTarget.dataset.channel ?? '')
    if ((squareChannels as readonly string[]).includes(raw)) {
      this.setData({ channel: raw as CommunityChannel })
    }
  },

  onTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ title: e.detail.value, error: '' })
  },

  onBodyInput(e: WechatMiniprogram.Input) {
    this.setData({ body: e.detail.value, error: '' })
  },

  onToggleAnonymous(e: WechatMiniprogram.SwitchChange) {
    this.setData({ anonymous: Boolean(e.detail.value) })
  },

  async onSubmit() {
    if (this.clearStaleDraft()) return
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
    const post = { zone: 'square' as const, channel: this.data.channel, title, body, anonymous: this.data.anonymous }
    const fingerprint = JSON.stringify(post)
    if (st.pending?.fingerprint !== fingerprint) st.pending = { fingerprint, key: createIdempotencyKey() }
    const active = () => composeStates.get(this) === st && st.owner === owner()
    this.setData({ submitting: true, error: '' })
    try {
      const receipt = await client.createPost(post, st.pending.key)
      if (!active()) return
      st.pending = undefined
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      if (!isVisible(this)) return
      wx.showToast({
        title: receipt.state === 'pending_review'
          ? this.data.t.community.post.submittedReview
          : this.data.t.community.post.published,
        icon: 'none',
      })
      wx.navigateBack()
    } catch (err) {
      if (active()) this.setData({ error: formatGuardErrorMessage(err, rt.rateLimit) })
    } finally {
      st.submitting = false
      if (active()) this.setData({ submitting: false })
    }
  },
}, { title: t => t.community.compose })
