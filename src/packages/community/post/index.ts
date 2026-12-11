import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  formatShortDateTime,
  isCommunityFeedEnabled,
  isCommunityWriteEnabled,
  type CommunityComment,
  type CommunityPost,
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

interface CommentRow {
  id: string
  body: string
  authorName: string
  isViewer: boolean
  isPostAuthor: boolean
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
  mediaPaths: Map<string, string>
  commentKey: string
  submitting: boolean
  reactBusy: boolean
  deletingPost: boolean
  deletingComments: Set<string>
  reporting: boolean
}

const postStates = new WeakMap<object, PostPageState>()

function stateOf(page: object): PostPageState {
  let st = postStates.get(page)
  if (!st) {
    st = {
      postId: '',
      reqSeq: 0,
      suspendedByGuard: false,
      rawPost: null,
      rawComments: [],
      mediaPaths: new Map(),
      commentKey: '',
      submitting: false,
      reactBusy: false,
      deletingPost: false,
      deletingComments: new Set(),
      reporting: false,
    }
    postStates.set(page, st)
  }
  return st
}

Page({
  data: {
    ...pageLocaleData(),
    canWrite: false,
    loading: false,
    loadingMoreComments: false,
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
    commentCount: 0,
    imagePaths: [] as string[],
    comments: [] as CommentRow[],
    commentsNextCursor: '',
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
    st.mediaPaths.clear()
  },

  renderView() {
    const st = stateOf(this)
    const t = this.data.t
    const post = st.rawPost
    const comments: CommentRow[] = st.rawComments.map((c) => ({
      id: c.id,
      body: c.body,
      authorName: c.author.anonymous ? t.common.anonymousStudent : (c.author.display_name || t.common.anonymousStudent),
      isViewer: Boolean(c.author.is_viewer),
      isPostAuthor: Boolean(c.is_post_author),
      revision: c.revision,
      timeText: formatShortDateTime(c.created_at),
    }))
    if (!post) {
      this.setData({ comments })
      return
    }
    const imagePaths = (post.images ?? [])
      .map((refId) => st.mediaPaths.get(refId) ?? '')
      .filter(Boolean)
    this.setData({
      title: post.title ?? '',
      body: post.body ?? '',
      channelLabel: t.community.channels[post.channel] ?? post.channel,
      authorName: post.author?.anonymous ? t.common.anonymousStudent : (post.author?.display_name || t.common.anonymousStudent),
      timeText: formatShortDateTime(post.created_at),
      isViewer: Boolean(post.author?.is_viewer),
      liked: Boolean(post.liked),
      likeCount: post.like_count ?? 0,
      collected: Boolean(post.collected),
      collectCount: post.collect_count ?? 0,
      commentCount: post.comment_count ?? comments.length,
      imagePaths,
      comments,
    })
  },

  hydrateImages(images: readonly string[] | undefined, seq: number, startEpoch: number, signal: AbortSignal) {
    const refs = (images ?? []).filter(Boolean)
    if (!refs.length) return
    const st = stateOf(this)
    const rt = getRuntime()
    void Promise.all(
      refs.map(async (refId) => {
        if (st.mediaPaths.has(refId)) return
        try {
          const localPath = await downloadCommunityMedia(rt, refId, signal)
          if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch() || signal.aborted) return
          st.mediaPaths.set(refId, localPath)
        } catch {
          // Ignore individual image failures so text and comments stay visible.
        }
      }),
    ).then(() => {
      if (seq === st.reqSeq && startEpoch === rt.getScopeEpoch() && !signal.aborted) {
        this.renderView()
      }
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
      const [post, commentPage] = await Promise.all([
        rt.fetchScoped(
          queryKeys.community.post(rt.scope(), st.postId),
          (signal) => client.getPost(st.postId, signal),
          staleTimes.feed,
          controller.signal,
        ),
        rt.fetchScoped(
          queryKeys.community.comments(rt.scope(), st.postId),
          (signal) => client.listComments(st.postId, { limit: 30 }, signal),
          staleTimes.feed,
          controller.signal,
        ),
      ])
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      st.rawPost = post
      st.rawComments = commentPage.items
      this.setData({ loading: false, commentsNextCursor: commentPage.next_cursor ?? '' })
      this.renderView()
      this.hydrateImages(post.images, seq, startEpoch, controller.signal)
    } catch (err) {
      if (seq !== st.reqSeq) return
      this.setData({ loading: false, error: recordRateLimitOrFormatError(err, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
    }
  },

  async onLoadMoreComments() {
    const st = stateOf(this)
    const cursor = this.data.commentsNextCursor
    if (!cursor || this.data.loadingMoreComments || !st.postId) return
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    const client = createCommunityClient(rt)
    if (!client) return
    this.setData({ loadingMoreComments: true })
    try {
      const page = await rt.fetchScoped(
        queryKeys.community.comments(rt.scope(), st.postId, { cursor }),
        (signal) => client.listComments(st.postId, { cursor, limit: 30 }, signal),
        staleTimes.feed,
      )
      if (rt.getScopeEpoch() !== startEpoch) return
      st.rawComments = [...st.rawComments, ...page.items]
      this.setData({ commentsNextCursor: page.next_cursor ?? '' })
      this.renderView()
    } catch (err) {
      if (rt.getScopeEpoch() === startEpoch) {
        wx.showToast({ title: recordRateLimitOrFormatError(err, rt.rateLimit), icon: 'none' })
      }
    } finally {
      this.setData({ loadingMoreComments: false })
    }
  },

  onRetry() {
    void this.loadPost()
  },

  onPreviewImage(e: WechatMiniprogram.TouchEvent) {
    const src = String(e.currentTarget.dataset.src ?? '')
    if (!src) return
    const urls = this.data.imagePaths.length ? this.data.imagePaths : [src]
    wx.previewImage({ current: src, urls })
  },

  async onToggleLike() {
    const st = stateOf(this)
    if (st.reactBusy || !st.rawPost) return
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) return
    st.reactBusy = true
    try {
      const receipt = await client.setLike(st.rawPost.id, !st.rawPost.liked, createIdempotencyKey())
      st.rawPost = { ...st.rawPost, liked: receipt.active, like_count: receipt.count }
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), st.rawPost.id) })
      this.renderView()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.reactBusy = false
    }
  },

  async onToggleCollect() {
    const st = stateOf(this)
    if (st.reactBusy || !st.rawPost) return
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    if (!client) return
    st.reactBusy = true
    try {
      const receipt = await client.setCollect(st.rawPost.id, !st.rawPost.collected, createIdempotencyKey())
      st.rawPost = { ...st.rawPost, collected: receipt.active, collect_count: receipt.count }
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), st.rawPost.id) })
      this.renderView()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.reactBusy = false
    }
  },

  onDeletePost() {
    const st = stateOf(this)
    if (!st.rawPost || st.deletingPost) return
    const target = st.rawPost
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.post.deleteConfirm,
      success: (res) => {
        if (!res.confirm || st.deletingPost) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          st.deletingPost = true
          try {
            await client.deletePost(target.id, target.revision, createIdempotencyKey())
            rt.queryClient.removeQueries({ queryKey: queryKeys.community.post(rt.scope(), target.id) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
            wx.showToast({ title: this.data.t.community.post.deleted, icon: 'none' })
            wx.navigateBack()
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          } finally {
            st.deletingPost = false
          }
        })()
      },
    })
  },

  onDeleteComment(e: WechatMiniprogram.TouchEvent) {
    const st = stateOf(this)
    const id = String(e.currentTarget.dataset.id ?? '')
    const rev = Number(e.currentTarget.dataset.revision ?? 0)
    if (!id || !rev || st.deletingComments.has(id)) return
    wx.showModal({
      title: this.data.t.community.post.deletePost,
      content: this.data.t.community.post.deleteCommentConfirm,
      success: (res) => {
        if (!res.confirm || st.deletingComments.has(id)) return
        void (async () => {
          const rt = getRuntime()
          const client = createCommunityClient(rt)
          if (!client) return
          st.deletingComments.add(id)
          try {
            await client.deleteComment(id, rev, createIdempotencyKey())
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.comments(rt.scope(), st.postId) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), st.postId) })
            void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
            wx.showToast({ title: this.data.t.community.post.deleted, icon: 'none' })
            await this.loadPost()
          } catch (err) {
            wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
          } finally {
            st.deletingComments.delete(id)
          }
        })()
      },
    })
  },

  promptAndReport(kind: 'post' | 'comment', id: string) {
    const st = stateOf(this)
    if (st.reporting || !id) return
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
            if (kind === 'post') {
              await client.reportPost(id, { category: 'other', reason }, createIdempotencyKey())
            } else {
              await client.reportComment(id, { category: 'other', reason }, createIdempotencyKey())
            }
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

  onReportPost() {
    const post = stateOf(this).rawPost
    if (post) this.promptAndReport('post', post.id)
  },

  onReportComment(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    if (id) this.promptAndReport('comment', id)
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
      const receipt = await client.createComment(st.postId, { body, anonymous: this.data.commentAnonymous }, st.commentKey)
      st.commentKey = ''
      this.setData({ commentDraft: '', commentAnonymous: false })
      wx.showToast({
        title: receipt.state === 'pending_review'
          ? this.data.t.community.post.submittedReview
          : this.data.t.community.post.commentPosted,
        icon: 'none',
      })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.comments(rt.scope(), st.postId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), st.postId) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      await this.loadPost()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.submitting = false
      this.setData({ submitting: false })
    }
  },
})
