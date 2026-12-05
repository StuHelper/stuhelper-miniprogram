import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    nickname: '林知夏',
    userId: 'demo-user-1',
    bio: '计算机学院 · 2024级',
    avatarLetter: '林',
    verified: true,
  },

  onShow() {
    const rt = getRuntime()
    const snap = rt.session.state
    const nickname = snap.session?.profile.nickname || '林知夏'
    const rawBio = (snap.session?.profile as Record<string, unknown> | undefined)?.bio
    this.setData({
      ...pageLocaleData(),
      nickname,
      userId: snap.session?.profile.id || 'guest',
      bio: typeof rawBio === 'string' ? rawBio : '计算机学院 · 2024级',
      avatarLetter: nickname.slice(0, 1).toUpperCase() || 'S',
      verified: snap.state === 'member',
    })
  },

  onChangeAvatar() {
    wx.showToast({ title: '头像修改将在接入媒体上传后开放', icon: 'none' })
  },

  onEditNickname() {
    wx.showModal({
      title: '修改名字',
      editable: true,
      placeholderText: this.data.nickname,
      success: (res) => {
        if (res.confirm && res.content.trim()) {
          const nickname = res.content.trim()
          this.setData({ nickname, avatarLetter: nickname.slice(0, 1).toUpperCase() })
          wx.showToast({ title: '已更新预览昵称', icon: 'success' })
        }
      },
    })
  },

  onEditBio() {
    wx.showModal({
      title: '修改简介',
      editable: true,
      placeholderText: this.data.bio || '介绍一下自己',
      success: (res) => {
        if (res.confirm) {
          this.setData({ bio: res.content.trim() })
          wx.showToast({ title: '简介已更新', icon: 'success' })
        }
      },
    })
  },

  onOpenVerification() {
    wx.navigateTo({ url: '/packages/account/verification/index' })
  },
})
