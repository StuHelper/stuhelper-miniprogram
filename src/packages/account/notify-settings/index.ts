import { pageLocaleData } from '../../../i18n/index'

Page({
  data: {
    ...pageLocaleData(),
    likes: true,
    comments: true,
    mentions: true,
    groupChat: true,
    verification: true,
    newResources: true,
  },

  onToggle(e: WechatMiniprogram.SwitchChange) {
    const key = e.currentTarget.dataset.key as string | undefined
    if (!key) return
    this.setData({ [key]: !!e.detail.value })
  },
})
