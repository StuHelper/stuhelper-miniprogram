import { pageLocaleData } from '../../../i18n/index'
import type { ChatGroup } from '../../../services/community'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    groupId: '',
    group: null as ChatGroup | null,
    draft: '',
  },

  onLoad(query: Record<string, string>) {
    const groupId = decodeURIComponent(query.id || '')
    this.setData({ groupId })
    getRuntime().community.markGroupRead(groupId)
    this.refresh()
  },

  refresh() {
    const found = getRuntime().community.getGroup(this.data.groupId)
    if (found) {
      wx.setNavigationBarTitle({ title: `${found.name} (${found.members})` })
      this.setData({ group: { ...found, messages: [...found.messages] } })
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ draft: e.detail.value })
  },

  onSend() {
    const text = this.data.draft.trim()
    if (!text) return
    const rt = getRuntime()
    const sender = rt.session.state.session?.profile.nickname || '林知夏'
    rt.community.sendMessage(this.data.groupId, text, sender)
    this.setData({ draft: '' })
    this.refresh()
  },

  onShareCourse() {
    const rt = getRuntime()
    const sender = rt.session.state.session?.profile.nickname || '林知夏'
    rt.community.sendMessage(this.data.groupId, '推荐大家看看这门课的评课和资料：', sender, {
      kind: 'course',
      id: 'course-ds',
      title: '数据结构与算法分析',
      sub: 'B3I062140 · 94% 推荐 · 128 条评价',
    })
    this.refresh()
  },

  onOpenCard(e: WechatMiniprogram.TouchEvent) {
    const kind = e.currentTarget.dataset.kind as string | undefined
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const url = kind === 'resource'
      ? `/packages/resources/detail/index?id=${encodeURIComponent(id)}`
      : `/packages/academic/course/index?id=${encodeURIComponent(id)}`
    wx.navigateTo({ url })
  },
})
