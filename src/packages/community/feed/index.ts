import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  consumePendingFeedChannel,
  createCommunityClient,
  formatCourseAttendance,
  formatShortDateTime,
  isCommunityFeedEnabled,
  isCommunityWriteEnabled,
  squareChannels,
  type BoyaCourse,
  type CommunityChannel,
  type CommunityPost,
  type CommunityZone,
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

interface FeedPostRow {
  id: string
  title: string
  body: string
  channelLabel: string
  authorName: string
  timeText: string
  liked: boolean
  likeCount: number
  collected: boolean
  collectCount: number
  commentCount: number
  pendingReview: boolean
  imagePaths: string[]
}

interface FeedBoyaRow {
  id: string
  courseName: string
  categoryName: string
  campusName: string
  teacherMeta: string
  location: string
  startTimeText: string
  attendanceMode: 'mutual_aid' | 'default' | 'none'
  attendanceSummary: string
}

interface FeedPageState {
  reqSeq: number
  controller?: AbortController
  suspendedByGuard: boolean
  stopCooldown?: () => void
  rawPosts: CommunityPost[]
  rawBoya: BoyaCourse[]
  mediaPaths: Map<string, string>
  reactingIds: Set<string>
  appliedQuery: string
}

const feedStates = new WeakMap<object, FeedPageState>()

function stateOf(page: object): FeedPageState {
  let st = feedStates.get(page)
  if (!st) {
    st = {
      reqSeq: 0,
      suspendedByGuard: false,
      rawPosts: [],
      rawBoya: [],
      mediaPaths: new Map(),
      reactingIds: new Set(),
      appliedQuery: '',
    }
    feedStates.set(page, st)
  }
  return st
}

Page({
  data: {
    ...pageLocaleData(),
    enabled: false,
    canWrite: false,
    zone: 'square' as CommunityZone,
    channel: '' as '' | CommunityChannel,
    channels: squareChannels as readonly CommunityChannel[],
    searchDraft: '',
    loading: false,
    loadingMore: false,
    postsNextCursor: '',
    boyaNextCursor: '',
    posts: [] as FeedPostRow[],
    boyaCourses: [] as FeedBoyaRow[],
    rateLimitSeconds: 0,
    rateLimitText: '',
    error: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    const zoneRaw = safeDecodeURIComponent(options.zone ?? '')
    const chRaw = safeDecodeURIComponent(options.channel ?? '')
    const zone: CommunityZone = zoneRaw === 'mutual_aid' ? 'mutual_aid' : 'square'
    const channel: '' | CommunityChannel = zone === 'square' && (squareChannels as readonly string[]).includes(chRaw)
      ? (chRaw as CommunityChannel)
      : ''
    this.setData({ zone, channel })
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
    const createdChannel = consumePendingFeedChannel()
    if (createdChannel) {
      st.appliedQuery = ''
      this.setData({
        zone: 'square',
        channel: createdChannel,
        searchDraft: '',
        postsNextCursor: '',
      })
      void this.loadList(true).then(() => {
        wx.pageScrollTo?.({ scrollTop: 0, duration: 200 })
      })
      return
    }
    void this.loadList(true)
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
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
    st.stopCooldown?.()
    st.stopCooldown = undefined
    st.rawPosts = []
    st.rawBoya = []
    st.mediaPaths.clear()
    st.reactingIds.clear()
  },

  onSwitchZone(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.zone === 'mutual_aid' ? 'mutual_aid' : 'square'
    if (next === this.data.zone) return
    const st = stateOf(this)
    st.appliedQuery = this.data.searchDraft.trim()
    this.setData({ zone: next, channel: '', postsNextCursor: '', boyaNextCursor: '' })
    void this.loadList(true)
  },

  onPickChannel(e: WechatMiniprogram.TouchEvent) {
    const raw = String(e.currentTarget.dataset.channel ?? '')
    const next: '' | CommunityChannel = (squareChannels as readonly string[]).includes(raw)
      ? (raw as CommunityChannel)
      : ''
    if (next === this.data.channel) return
    this.setData({ channel: next, postsNextCursor: '' })
    void this.loadList(true)
  },

  onSearchInput(e: WechatMiniprogram.Input) {
    this.setData({ searchDraft: e.detail.value })
  },

  onSearchConfirm() {
    stateOf(this).appliedQuery = this.data.searchDraft.trim()
    void this.loadList(true)
  },

  onOpenCompose() {
    const ch = this.data.channel || 'course'
    wx.navigateTo({ url: `/packages/community/compose/index?channel=${encodeURIComponent(ch)}` })
  },

  onOpenPost(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    if (!id) return
    wx.navigateTo({ url: `/packages/community/post/index?id=${encodeURIComponent(id)}` })
  },

  onPreviewPostImage(e: WechatMiniprogram.TouchEvent) {
    const postId = String(e.currentTarget.dataset.id ?? '')
    const src = String(e.currentTarget.dataset.src ?? '')
    if (!src) return
    const row = this.data.posts.find((p) => p.id === postId)
    const urls = row?.imagePaths.length ? row.imagePaths : [src]
    wx.previewImage({ current: src, urls })
  },

  onOpenBoya(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    if (!id) return
    wx.navigateTo({ url: `/packages/community/boya/index?id=${encodeURIComponent(id)}` })
  },

  onOpenBoyaSubmit(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    if (!id) return
    wx.navigateTo({ url: `/packages/community/boya-submit/index?id=${encodeURIComponent(id)}` })
  },

  async onToggleLike(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '')
    if (!id) return
    const st = stateOf(this)
    if (st.reactingIds.has(id)) return
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    const existing = st.rawPosts.find((p) => p.id === id)
    if (!client || !existing) return
    st.reactingIds.add(id)
    try {
      const receipt = await client.setLike(id, !existing.liked, createIdempotencyKey())
      st.rawPosts = st.rawPosts.map((p) => (p.id === id ? { ...p, liked: receipt.active, like_count: receipt.count } : p))
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.post(rt.scope(), id) })
      void rt.queryClient.invalidateQueries({ queryKey: queryKeys.community.posts(rt.scope()) })
      this.renderLists()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
    } finally {
      st.reactingIds.delete(id)
    }
  },

  onLoadMore() {
    const cursor = this.data.zone === 'mutual_aid' ? this.data.boyaNextCursor : this.data.postsNextCursor
    if (!cursor || this.data.loading || this.data.loadingMore) return
    void this.loadList(false)
  },

  onRetry() {
    void this.loadList(true)
  },

  renderLists() {
    const st = stateOf(this)
    const t = this.data.t
    const posts: FeedPostRow[] = st.rawPosts.map((p) => ({
      id: p.id,
      title: p.title ?? '',
      body: p.body ?? '',
      channelLabel: t.community.channels[p.channel] ?? p.channel,
      authorName: p.author?.anonymous ? t.common.anonymousStudent : (p.author?.display_name || t.common.anonymousStudent),
      timeText: formatShortDateTime(p.created_at),
      liked: Boolean(p.liked),
      likeCount: p.like_count ?? 0,
      collected: Boolean(p.collected),
      collectCount: p.collect_count ?? 0,
      commentCount: p.comment_count ?? 0,
      pendingReview: p.state === 'pending_review',
      imagePaths: (p.images ?? [])
        .slice(0, 3)
        .map((refId) => st.mediaPaths.get(refId) ?? '')
        .filter(Boolean),
    }))
    const boyaCourses: FeedBoyaRow[] = st.rawBoya.map((c) => {
      const att = formatCourseAttendance(c, t)
      return {
        id: c.id,
        courseName: c.course_name,
        categoryName: c.category_name || t.community.channels.boya,
        campusName: c.campus_name || '',
        teacherMeta: [c.teacher_name, c.college_name].filter(Boolean).join(' · '),
        location: c.location || '',
        startTimeText: formatShortDateTime(c.start_at),
        attendanceMode: att.mode,
        attendanceSummary: att.summary,
      }
    })
    this.setData({ posts, boyaCourses })
  },

  hydratePostImages(posts: readonly CommunityPost[], seq: number, startEpoch: number, signal: AbortSignal) {
    const st = stateOf(this)
    const rt = getRuntime()
    const missingRefs: string[] = []
    for (const p of posts) {
      for (const refId of (p.images ?? []).slice(0, 3)) {
        if (refId && !st.mediaPaths.has(refId) && !missingRefs.includes(refId)) {
          missingRefs.push(refId)
        }
      }
    }
    if (!missingRefs.length) return
    void Promise.all(
      missingRefs.map(async (refId) => {
        try {
          const localPath = await downloadCommunityMedia(rt, refId, signal)
          if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch() || signal.aborted) return
          st.mediaPaths.set(refId, localPath)
        } catch {
          // Skip individual image download failures without breaking the feed.
        }
      }),
    ).then(() => {
      if (seq === st.reqSeq && startEpoch === rt.getScopeEpoch() && !signal.aborted) {
        this.renderLists()
      }
    })
  },

  async loadList(reset: boolean) {
    const st = stateOf(this)
    st.controller?.abort()
    const controller = new AbortController()
    st.controller = controller
    const seq = ++st.reqSeq

    const rt = getRuntime()
    this.setData({ loading: reset, loadingMore: !reset, error: '' })
    try {
      if (rt.session.state.state === 'loading') {
        await rt.session.reload()
      }
      if (seq !== st.reqSeq) return
      const startEpoch = rt.getScopeEpoch()
      const capStatus = await rt.ensureCapabilities()
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
      if (capStatus === 'error') {
        this.setData({ loading: false, loadingMore: false, error: this.data.t.app.unavailable })
        return
      }
      const enabled = isCommunityFeedEnabled(rt.capabilities)
      const canWrite = isCommunityWriteEnabled(rt.capabilities)
      this.setData({ enabled, canWrite })
      if (!enabled) {
        st.rawPosts = []
        st.rawBoya = []
        this.setData({ loading: false, loadingMore: false, posts: [], boyaCourses: [] })
        return
      }
      const client = createCommunityClient(rt)
      if (!client) {
        this.setData({ loading: false, loadingMore: false, error: this.data.t.app.loginRequired })
        return
      }

      const q = st.appliedQuery
      if (this.data.zone === 'mutual_aid') {
        const cursor = reset ? '' : this.data.boyaNextCursor
        const page = await rt.fetchScoped(
          queryKeys.community.boyaCourses(rt.scope(), { q: q || undefined, cursor: cursor || undefined }),
          (signal) => client.listBoyaCourses({ ...(q ? { q } : {}), ...(cursor ? { cursor } : {}), limit: 20 }, signal),
          staleTimes.feed,
          controller.signal,
        )
        if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
        st.rawBoya = reset ? page.items : [...st.rawBoya, ...page.items]
        this.setData({ loading: false, loadingMore: false, boyaNextCursor: page.next_cursor ?? '' })
      } else {
        const cursor = reset ? '' : this.data.postsNextCursor
        const ch = this.data.channel || undefined
        const page = await rt.fetchScoped(
          queryKeys.community.posts(rt.scope(), { zone: 'square', channel: ch, q: q || undefined, cursor: cursor || undefined }),
          (signal) => client.listPosts({ zone: 'square', ...(ch ? { channel: ch } : {}), ...(q ? { q } : {}), ...(cursor ? { cursor } : {}), limit: 20 }, signal),
          staleTimes.feed,
          controller.signal,
        )
        if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
        st.rawPosts = reset ? page.items : [...st.rawPosts, ...page.items]
        this.setData({ loading: false, loadingMore: false, postsNextCursor: page.next_cursor ?? '' })
        this.hydratePostImages(page.items, seq, startEpoch, controller.signal)
      }
      this.renderLists()
    } catch (err) {
      if (seq !== st.reqSeq) return
      this.setData({
        loading: false,
        loadingMore: false,
        error: recordRateLimitOrFormatError(err, rt.rateLimit),
      })
    } finally {
      if (st.controller === controller) st.controller = undefined
    }
  },
})
