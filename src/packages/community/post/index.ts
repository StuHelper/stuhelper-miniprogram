import { pageLocaleData } from '../../../i18n/index'
import type { WallPost } from '../../../services/community'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    postId: '',
    post: null as WallPost | null,
    commentText: '',
    followed: false,
  },

  onLoad(query: Record<string, string>) {
    const postId = decodeURIComponent(query.id || '')
    this.setData({ postId })
    this.refresh()
  },

  refresh() {
    const found = getRuntime().community.getPost(this.data.postId)
    this.setData({ post: found ? { ...found, comments: [...found.comments] } : null })
  },

  onToggleFollow() {
    this.setData({ followed: !this.data.followed })
  },

  onToggleLike() {
    getRuntime().community.toggleLike(this.data.postId)
    this.refresh()
  },

  onToggleCollect() {
    getRuntime().community.toggleCollect(this.data.postId)
    this.refresh()
  },

  onCommentInput(e: WechatMiniprogram.Input) {
    this.setData({ commentText: e.detail.value })
  },

  onSendComment() {
    const text = this.data.commentText.trim()
    if (!text) return
    const rt = getRuntime()
    const author = rt.session.state.session?.profile.nickname || '林知夏'
    rt.community.addComment(this.data.postId, text, author)
    this.setData({ commentText: '' })
    this.refresh()
  },

  onOpenLink() {
    const link = this.data.post?.link
    if (!link) return
    const url = link.kind === 'course'
      ? `/packages/academic/course/index?id=${encodeURIComponent(link.id)}`
      : `/packages/resources/detail/index?id=${encodeURIComponent(link.id)}`
    wx.navigateTo({ url })
  },
})
