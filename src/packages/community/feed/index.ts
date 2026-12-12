import { closedAccountNumber } from '@stuhelper/sdk/validators'
import { showClosedProfile } from '../../../services/closed-profile'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import {
  createCommunityClient,
  formatCourseAttendance,
  isCommunityFeedEnabled,
  isCommunityWriteEnabled,
  squareChannels,
  type BoyaCourse,
  type CommunityChannel,
  type CommunityPost,
  type CommunityZone,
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

interface FeedPostRow {
  id: string
  title: string
  body: string
  channelLabel: string
  authorName: string
  closedAuthor: boolean
  timeText: string
  liked: boolean
  likeCount: number
  collected: boolean
  collectCount: number
  commentCount: number
  pendingReview: boolean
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
}

const feedStates = new WeakMap<object, FeedPageState>()

function stateOf(page: object): FeedPageState {
  let st = feedStates.get(page)
  if (!st) {
    st = { reqSeq: 0, suspendedByGuard: false, rawPosts: [], rawBoya: [] }
    feedStates.set(page, st)
  }
  return st
}

Page({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    enabled: false,
    canWrite: false,
    zone: 'square' as CommunityZone,
    channel: '' as '' | CommunityChannel,
    channels: squareChannels as readonly CommunityChannel[],
    query: '',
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
  },

  onSwitchZone(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.zone === 'mutual_aid' ? 'mutual_aid' : 'square'
    if (next === this.data.zone) return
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
    this.setData({ query: e.detail.value })
  },

  onSearchConfirm() {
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
    const rt = getRuntime()
    const client = createCommunityClient(rt)
    const st = stateOf(this)
    const existing = st.rawPosts.find((p) => p.id === id)
    if (!client || !existing) return
    try {
      const receipt = await client.setLike(id, !existing.liked, createIdempotencyKey())
      st.rawPosts = st.rawPosts.map((p) => (p.id === id ? { ...p, liked: receipt.active, like_count: receipt.count } : p))
      this.renderLists()
    } catch (err) {
      wx.showToast({ title: formatGuardErrorMessage(err, rt.rateLimit), icon: 'none' })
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
      closedAuthor: !!closedAccountNumber(p.author?.display_name),
      authorName: p.author?.display_name || t.common.anonymousStudent,
      timeText: formatShortDateTime(p.created_at),
      liked: Boolean(p.liked),
      likeCount: p.like_count ?? 0,
      collected: Boolean(p.collected),
      collectCount: p.collect_count ?? 0,
      commentCount: p.comment_count ?? 0,
      pendingReview: p.state === 'pending_review',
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

  async loadList(reset: boolean) {
    const st = stateOf(this)
    st.controller?.abort()
    const controller = new AbortController()
    st.controller = controller
    const seq = ++st.reqSeq

    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    this.setData({ loading: reset, loadingMore: !reset, error: '' })
    try {
      await rt.ensureCapabilities()
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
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

      const q = this.data.query.trim()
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
      }
      this.renderLists()
    } catch (err) {
      if (seq !== st.reqSeq || startEpoch !== rt.getScopeEpoch()) return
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
