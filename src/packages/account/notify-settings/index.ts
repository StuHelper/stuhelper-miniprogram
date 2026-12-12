import { feature } from '@stuhelper/sdk/capabilities'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    replyEnabled: true,
    likeEnabled: true,
    loading: false,
    saving: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.settings.notifications })
    void this.loadPreferences()
  },

  async loadPreferences() {
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    const startEpoch = rt.getScopeEpoch()
    const capStatus = await rt.ensureCapabilities()
    if (rt.getScopeEpoch() !== startEpoch) return
    const loc = pageLocaleData()
    if (capStatus === 'error') {
      this.setData({ error: loc.t.app.unavailable })
      return
    }
    if (!rt.hasCapability(feature.notifications)) {
      this.setData({ error: loc.t.app.moduleDisabled })
      return
    }
    if (rt.session.state.state !== 'member') {
      this.setData({ error: loc.t.app.loginRequired })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const prefs = await rt.notifications.preferences()
      this.setData({
        replyEnabled: prefs.reply_enabled,
        likeEnabled: prefs.like_enabled,
      })
    } catch (error) {
      this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      this.setData({ loading: false })
    }
  },

  async onToggle(e: WechatMiniprogram.SwitchChange) {
    const key = e.currentTarget.dataset.key as 'reply_enabled' | 'like_enabled' | undefined
    if (!key || this.data.saving) return
    const nextValue = !!e.detail.value
    const rt = getRuntime()
    const prevReply = this.data.replyEnabled
    const prevLike = this.data.likeEnabled
    this.setData({
      saving: true,
      replyEnabled: key === 'reply_enabled' ? nextValue : prevReply,
      likeEnabled: key === 'like_enabled' ? nextValue : prevLike,
    })
    try {
      const saved = await rt.notifications.savePreferences({ [key]: nextValue })
      this.setData({
        replyEnabled: saved.reply_enabled,
        likeEnabled: saved.like_enabled,
      })
    } catch (error) {
      this.setData({ replyEnabled: prevReply, likeEnabled: prevLike })
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
})
