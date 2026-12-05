import { pageLocaleData } from '../../../i18n/index'
import { WALL_CHANNELS } from '../../../services/community'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    channels: WALL_CHANNELS.filter((c) => c.id !== 'all'),
    channel: 'course',
    title: '',
    body: '',
    tagsText: '',
    anonymous: false,
  },

  onSelectChannel(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id) this.setData({ channel: id })
  },

  onTitleInput(e: WechatMiniprogram.Input) {
    this.setData({ title: e.detail.value })
  },

  onBodyInput(e: WechatMiniprogram.Input) {
    this.setData({ body: e.detail.value })
  },

  onTagsInput(e: WechatMiniprogram.Input) {
    this.setData({ tagsText: e.detail.value })
  },

  onToggleAnonymous(e: WechatMiniprogram.SwitchChange) {
    this.setData({ anonymous: !!e.detail.value })
  },

  onPublish() {
    if (!this.data.title.trim() || !this.data.body.trim()) {
      wx.showToast({ title: '请填写标题和正文', icon: 'none' })
      return
    }
    const rt = getRuntime()
    const author = rt.session.state.session?.profile.nickname || '林知夏'
    const tags = this.data.tagsText.split(/[\s,，#]+/).map((s) => s.trim()).filter(Boolean).slice(0, 4)
    rt.community.createPost({
      channel: this.data.channel,
      title: this.data.title,
      body: this.data.body,
      tags,
      anonymous: this.data.anonymous,
      author,
    })
    wx.showToast({ title: '发布成功', icon: 'success' })
    setTimeout(() => wx.navigateBack(), 400)
  },
})
