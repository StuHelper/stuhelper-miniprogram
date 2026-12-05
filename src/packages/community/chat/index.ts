import { pageLocaleData } from '../../../i18n/index'
import type { ChatGroup } from '../../../services/community'
import { getRuntime } from '../../../services/runtime'

function strokeSvg(body: string, stroke: string): string {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}`
}

function solidSvg(body: string, fill: string, cutout: string): string {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" stroke="none">${body.replace(/CUT/g, cutout)}</svg>`)}`
}

function buildChatIcons(fg: string, bgCut: string) {
  return {
    voice: strokeSvg('<circle cx="12" cy="12" r="9.2"/><path d="M9.5 9.5a3.5 3.5 0 0 1 0 5"/><path d="M12.5 7.5a6.5 6.5 0 0 1 0 9"/>', fg),
    emoji: strokeSvg('<circle cx="12" cy="12" r="9.2"/><path d="M8.5 14.2s1.5 2 3.5 2 3.5-2 3.5-2"/><circle cx="9.2" cy="10" r="0.8" fill="' + fg + '"/><circle cx="14.8" cy="10" r="0.8" fill="' + fg + '"/>', fg),
    plus: strokeSvg('<circle cx="12" cy="12" r="9.2"/><line x1="12" y1="8.2" x2="12" y2="15.8"/><line x1="8.2" y1="12" x2="15.8" y2="12"/>', fg),
    photo: solidSvg('<rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.6" cy="9.6" r="1.6" fill="CUT"/><path d="M5.5 17.5l4.2-4.6 3.1 3.1 2.4-2.5 3.3 4z" fill="CUT"/>', fg, bgCut),
    camera: solidSvg('<path d="M9.2 4.5h5.6l1.3 2H19a2.5 2.5 0 0 1 2.5 2.5v8.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5V9A2.5 2.5 0 0 1 5 6.5h2.9l1.3-2z"/><circle cx="12" cy="13" r="3.4" fill="CUT"/>', fg, bgCut),
    course: solidSvg('<rect x="4.5" y="3.5" width="15" height="17" rx="3"/><rect x="8" y="8" width="8" height="1.8" rx="0.9" fill="CUT"/><rect x="8" y="12" width="5.5" height="1.8" rx="0.9" fill="CUT"/>', fg, bgCut),
    file: solidSvg('<path d="M3.5 6.5A2.5 2.5 0 0 1 6 4h3.8l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v8.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5v-11z"/>', fg, bgCut),
    note: solidSvg('<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h10a2.5 2.5 0 0 1 2.5 2.5v8.8A2.5 2.5 0 0 1 17 16.8h-3.6L12 19.8l-1.4-3H7a2.5 2.5 0 0 1-2.5-2.5V5.5z"/><path d="M9.6 7.4h1.4l-.8 5.2H8.8l.8-5.2zm4 0H15l-.8 5.2h-1.4l.8-5.2zM8 9.2h7.6v1.2H8V9.2zm-.4 2.4h7.6v1.2H7.6v-1.2z" fill="CUT"/>', fg, bgCut),
    calendar: solidSvg('<rect x="4" y="5" width="16" height="15" rx="3"/><rect x="7.5" y="2.8" width="2" height="4" rx="1"/><rect x="14.5" y="2.8" width="2" height="4" rx="1"/><path d="M8.8 13.1l2.1 2.1 4.4-4.4" stroke="CUT" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>', fg, bgCut),
    notice: solidSvg('<path d="M12 3.5a5.5 5.5 0 0 0-5.5 5.5v4.2L4.8 16h14.4l-1.7-2.8V9A5.5 5.5 0 0 0 12 3.5z"/><path d="M9.8 17.5a2.3 2.3 0 0 0 4.4 0h-4.4z"/>', fg, bgCut),
    folder: solidSvg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5v-13z"/><rect x="7.5" y="7" width="9" height="2" rx="1" fill="CUT"/><rect x="7.5" y="11" width="9" height="2" rx="1" fill="CUT"/><rect x="7.5" y="15" width="6" height="2" rx="1" fill="CUT"/>', fg, bgCut),
  }
}

const iconsLight = buildChatIcons('#262629', '#ffffff')
const iconsDark = buildChatIcons('#f0f0f5', '#242428')

function currentChatIcons() {
  try {
    const info = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
    return info.theme === 'dark' ? iconsDark : iconsLight
  } catch {
    return iconsLight
  }
}

const quickEmojis = ['😄', '👍', '🔥', '🎉', '🙏', '😭', '🤔', '💯', '📚', '💻', '✨', '❤️', '🥳', '🫡']

Page({
  data: {
    ...pageLocaleData(),
    icons: iconsLight,
    emojis: quickEmojis,
    tray: 'none' as 'none' | 'plus' | 'emoji',
    groupId: '',
    group: null as ChatGroup | null,
    draft: '',
  },

  onLoad(query: Record<string, string>) {
    const groupId = decodeURIComponent(query.id || '')
    this.setData({ groupId, icons: currentChatIcons() })
    getRuntime().community.markGroupRead(groupId)
    this.refresh()
  },

  onShow() {
    this.setData({ icons: currentChatIcons() })
  },

  refresh() {
    const found = getRuntime().community.getGroup(this.data.groupId)
    if (found) {
      wx.setNavigationBarTitle({ title: `${found.name} (${found.members})` })
      this.setData({ group: { ...found, messages: [...found.messages] } })
    }
  },

  onTogglePlus() {
    this.setData({ tray: this.data.tray === 'plus' ? 'none' : 'plus' })
  },

  onToggleEmoji() {
    this.setData({ tray: this.data.tray === 'emoji' ? 'none' : 'emoji' })
  },

  onCloseTray() {
    if (this.data.tray !== 'none') this.setData({ tray: 'none' })
  },

  onPickEmoji(e: WechatMiniprogram.TouchEvent) {
    const ch = e.currentTarget.dataset.e as string | undefined
    if (ch) this.setData({ draft: `${this.data.draft}${ch}` })
  },

  onVoiceHint() {
    wx.showToast({ title: '语音消息将在群聊实时服务上线后开放', icon: 'none' })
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
    this.setData({ draft: '', tray: 'none' })
    this.refresh()
  },

  onPickPhoto() {
    this.setData({ tray: 'none' })
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album'],
      success: () => {
        const rt = getRuntime()
        const sender = rt.session.state.session?.profile.nickname || '林知夏'
        rt.community.sendMessage(this.data.groupId, '[图片]（演示模式已选择 1 张图片）', sender)
        this.refresh()
      },
    })
  },

  onTakePhoto() {
    this.setData({ tray: 'none' })
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera'],
      success: () => {
        const rt = getRuntime()
        const sender = rt.session.state.session?.profile.nickname || '林知夏'
        rt.community.sendMessage(this.data.groupId, '[拍摄图片]（演示模式已拍摄 1 张图片）', sender)
        this.refresh()
      },
    })
  },

  onShareCourse() {
    const rt = getRuntime()
    const sender = rt.session.state.session?.profile.nickname || '林知夏'
    rt.community.sendMessage(this.data.groupId, '推荐大家看看这门课的评课和评分：', sender, {
      kind: 'course',
      id: 'course-ds',
      title: '数据结构与算法分析',
      sub: 'B3I062140 · 94% 推荐 · 128 条评价',
    })
    this.setData({ tray: 'none' })
    this.refresh()
  },

  onShareResource() {
    const rt = getRuntime()
    const sender = rt.session.state.session?.profile.nickname || '林知夏'
    rt.community.sendMessage(this.data.groupId, '把这份期末真题发群里，点卡片就能直接看：', sender, {
      kind: 'resource',
      id: 'res-ds-exam',
      title: '数据结构近五年期末真题与考点精讲.pdf',
      sub: '历年真题 · 4.8 MB · 682 次下载',
    })
    this.setData({ tray: 'none' })
    this.refresh()
  },

  onOpenCompose() {
    this.setData({ tray: 'none' })
    wx.navigateTo({ url: '/packages/community/compose/index' })
  },

  onOpenSchedule() {
    this.setData({ tray: 'none' })
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onShowNotice() {
    this.setData({ tray: 'none' })
    wx.showModal({
      title: '群公告',
      content: this.data.group?.notice || '暂无群公告',
      showCancel: false,
    })
  },

  onOpenResources() {
    this.setData({ tray: 'none' })
    wx.setStorageSync('stuhelper.dir_tab', 'resource')
    wx.switchTab({ url: '/pages/directory/index' })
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
