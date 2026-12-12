import { registerPage, beginRead, pageAction, isVisible } from '../../../services/page'
import { communityByline, showClosedProfile } from '../../../services/closed-profile'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  isCommunityWriteEnabled,
  isCommunityFeedEnabled,
  type CommunityComment,
  type CommunityPost,
} from '../../../services/community'
import { formatShortDateTime } from '../../../services/date-time'
import {
  formatGuardErrorMessage,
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
  rawPost: CommunityPost | null
  rawComments: CommunityComment[]
  reacting: boolean
  commentKey: string
  submitting: boolean
}

const postStates = new WeakMap<object, PostPageState>()

function stateOf(page: object): PostPageState {
  let st = postStates.get(page)
  if (!st) {
    st = { postId: '', rawPost: null, rawComments: [], commentKey: '', reacting: false, submitting: false }
    postStates.set(page, st)
  }
  return st
}

registerPage({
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
    void this.loadPost()
  },

  onScopeReset() {
    const { postId } = stateOf(this)
    postStates.delete(this)
    stateOf(this).postId = postId
  },

  onLocaleChange() { this.renderView() },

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
    const signal = beginRead(this)
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading') await rt.session.reload()
      if (signal.aborted) return
      const status = await rt.ensureCapabilities()
      if (signal.aborted || startEpoch !== rt.getScopeEpoch()) return
      if (status === 'error' || !isCommunityFeedEnabled(rt.capabilities)) {
        this.setData({ loading: false, canWrite: false, error: status === 'error' ? this.data.t.app.unavailable : this.data.t.app.moduleDisabled })
        return
      }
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
          signal,
        ),
        rt.fetchScoped(
          queryKeys.community.comments(rt.scope(), st.postId),
          (signal) => client.listComments(st.postId, { limit: 50 }, signal),
          staleTimes.feed,
          signal,
        ),
      ])
      if (signal.aborted || startEpoch !== rt.getScopeEpoch()) return
      st.rawPost = post
      st.rawComments = commentPage.items
      this.setData({ loading: false })
      this.renderView()
    } catch (err) {
      if (signal.aborted || startEpoch !== rt.getScopeEpoch()) return
      this.setData({ loading: false, error: recordRateLimitOrFormatError(err, rt.rateLimit) })
    }
  },

  onToggleLike() { return this.toggleReaction('like') },
  onToggleCollect() { return this.toggleReaction('collect') },

  async toggleReaction(action: 'like' | 'collect') {
    const st = stateOf(this)
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    const post = st.rawPost
    if (!client || !post || st.reacting) return
    const current = pageAction(this)
    st.reacting = true
    try {
      const result = action === 'like'
        ? await client.setLike(post.id, !post.liked, createIdempotencyKey())
        : await client.setCollect(post.id, !post.collected, createIdempotencyKey())
      if (!current()) return
      const patch = action === 'like'
        ? { liked: result.active, like_count: result.count }
        : { collected: result.active, collect_count: result.count }
      st.rawPost = { ...post, ...patch }
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), post.id) })
      this.renderView()
    } catch (err) {
      if (current() && isVisible(this)) wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.reacting = false
    }
  },

  onDeletePost() {
    const st = stateOf(this)
    if (!st.rawPost) return
    const target = st.rawPost
    const current = pageAction(this)
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.post.deleteConfirm,
      success: (res) => {
        if (!res.confirm || !current() || !isVisible(this)) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          try {
            await client.deletePost(target.id, target.revision, createIdempotencyKey())
            if (!current()) return
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
            if (!isVisible(this)) return
            wx.showToast({ title: this.data.t.community.post.deleted, icon: 'none' })
            wx.navigateBack()
          } catch (err) {
            if (current() && isVisible(this)) wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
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
    const current = pageAction(this)
    st.submitting = true
    if (!st.commentKey) st.commentKey = createIdempotencyKey()
    this.setData({ submitting: true })
    try {
      await client.createComment(st.postId, { body, anonymous: this.data.commentAnonymous }, st.commentKey)
      if (!current()) return
      st.commentKey = ''
      this.setData({ commentDraft: '', commentAnonymous: false })
      wx.showToast({ title: this.data.t.community.post.commentPosted, icon: 'none' })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.comments(rt.scope(), st.postId) })
      if (isVisible(this)) await this.loadPost()
    } catch (err) {
      if (current() && isVisible(this)) wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.submitting = false
      if (current()) this.setData({ submitting: false })
    }
  },
}, { cooldown: true, title: t => t.community.title })
