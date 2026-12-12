import { communityByline, showClosedProfile } from '../../../services/closed-profile'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  isCommunityWriteEnabled,
  type CommunityComment,
  type CommunityPost,
} from '../../../services/community'
import { formatShortDateTime } from '../../../services/date-time'
import {
  bindRateLimitCountdown,
  formatGuardErrorMessage,
  hasActiveGuardChallenge,
  recordRateLimitOrFormatError,
} from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface CommentRow {
  id: string
  body: string
  authorName: string
  isViewer: boolean
  revision: number
  timeText: string
}

interface PostPageState {
  postId: string
  reqSeq: number
  controller?: AbortController
  suspendedByGuard: boolean
  stopCooldown?: () => void
  rawPost: CommunityPost | null
  rawComments: CommunityComment[]
  commentKey: string
  submitting: boolean
}

const postStates = new WeakMap<object, PostPageState>()

function stateOf(page: object): PostPageState {
  let st = postStates.get(page)
  if (!st) {
    st = { postId: '', reqSeq: 0, suspendedByGuard: false, rawPost: null, rawComments: [], commentKey: '', submitting: false }
    postStates.set(page, st)
  }
  return st
}

Page({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    canWrite: false,
    loading: false,
    error: '',
    rateLimitSeconds: 0,
    rateLimitText: '',
    title: '',
    body: '',
    channelLabel: '',
    authorName: '',
    timeText: '',
    isViewer: false,
    liked: false,
    likeCount: 0,
    collected: false,
    collectCount: 0,
    comments: [] as CommentRow[],
    commentDraft: '',
    commentAnonymous: false,
    submitting: false,
  },

  onLoad(options: Record<string, string | undefined>) {
    stateOf(this).postId = safeDecodeURIComponent(options.id ?? '')
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData({ ...loc })
    wx.setNavigationBarTitle({ title: loc.t.community.title })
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
    void this.loadPost()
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
    const post = st.rawPost
    const comments: CommentRow[] = st.rawComments.map((c) => ({
      id: c.id,
      body: c.body,
      ...communityByline(c.author, t.common.anonymousStudent),
      isViewer: Boolean(c.author.is_viewer),
      revision: c.revision,
      timeText: formatShortDateTime(c.created_at),
    }))
    if (!post) {
      this.setData({ comments })
      return
    }
    this.setData({
      title: post.title ?? '',
      body: post.body ?? '',
      channelLabel: t.community.channels[post.channel] ?? post.channel,
      ...communityByline(post.author, t.common.anonymousStudent),
      timeText: formatShortDateTime(post.created_at),
      isViewer: Boolean(post.author?.is_viewer),
      liked: Boolean(post.liked),
      likeCount: post.like_count ?? 0,
      collected: Boolean(post.collected),
      collectCount: post.collect_count ?? 0,
      comments,
    })
  },

  async loadPost() {
    const st = stateOf(this)
    if (!st.postId) return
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
      const [post, commentPage] = await Promise.all([
        rt.fetchScoped(
          queryKeys.community.post(rt.scope(), st.postId),
          (signal) => client.getPost(st.postId, signal),
          staleTimes.feed,
          controller.signal,
        ),
        rt.fetchScoped(
          queryKeys.community.comments(rt.scope(), st.postId),
          (signal) => client.listComments(st.postId, { limit: 50 }, signal),
          staleTimes.feed,
          controller.signal,
        ),
      ])
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      st.rawPost = post
      st.rawComments = commentPage.items
      this.setData({ loading: false })
      this.renderView()
    } catch (err) {
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      this.setData({ loading: false, error: recordRateLimitOrFormatError(err, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
    }
  },

  async onToggleLike() {
    const st = stateOf(this)
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client || !st.rawPost) return
    try {
      const receipt = await client.setLike(st.rawPost.id, !st.rawPost.liked, createIdempotencyKey())
      st.rawPost = { ...st.rawPost, liked: receipt.active, like_count: receipt.count }
      this.renderView()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    }
  },

  async onToggleCollect() {
    const st = stateOf(this)
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client || !st.rawPost) return
    try {
      const receipt = await client.setCollect(st.rawPost.id, !st.rawPost.collected, createIdempotencyKey())
      st.rawPost = { ...st.rawPost, collected: receipt.active, collect_count: receipt.count }
      this.renderView()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    }
  },

  onDeletePost() {
    const st = stateOf(this)
    if (!st.rawPost) return
    const target = st.rawPost
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.post.deleteConfirm,
      success: (res) => {
        if (!res.confirm) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          try {
            await client.deletePost(target.id, target.revision, createIdempotencyKey())
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
            wx.showToast({ title: this.data.t.community.post.deleted, icon: 'none' })
            wx.navigateBack()
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          }
        })()
      },
    })
  },

  onCommentInput(e: WechatMiniprogram.Input) {
    stateOf(this).commentKey = ''
    this.setData({ commentDraft: e.detail.value })
  },

  onCommentAnonChange(e: WechatMiniprogram.SwitchChange) {
    stateOf(this).commentKey = ''
    this.setData({ commentAnonymous: Boolean(e.detail.value) })
  },

  async onSubmitComment() {
    const st = stateOf(this)
    const body = this.data.commentDraft.trim()
    if (!body || st.submitting || !st.postId) return
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) return
    st.submitting = true
    if (!st.commentKey) st.commentKey = createIdempotencyKey()
    this.setData({ submitting: true })
    try {
      await client.createComment(st.postId, { body, anonymous: this.data.commentAnonymous }, st.commentKey)
      st.commentKey = ''
      this.setData({ commentDraft: '', commentAnonymous: false })
      wx.showToast({ title: this.data.t.community.post.commentPosted, icon: 'none' })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.comments(rt.scope(), st.postId) })
      await this.loadPost()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.submitting = false
      this.setData({ submitting: false })
    }
  },
})
