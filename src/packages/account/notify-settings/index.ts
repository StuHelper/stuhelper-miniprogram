import { registerPage, beginRead, pageAction } from '../../../services/page'
import { feature } from '@stuhelper/sdk/capabilities'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

registerPage({
  data: {
    ...pageLocaleData(),
    replyEnabled: true,
    likeEnabled: true,
    loading: false,
    saving: false,
    error: '',
  },

  onShow() {
    void this.loadPreferences()
  },

  async loadPreferences() {
    if (this.data.saving) return
    const signal = beginRead(this)
    const rt = getRuntime()
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (signal.aborted) return
    const capStatus = await rt.ensureCapabilities()
    if (signal.aborted) return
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
      const prefs = await rt.notifications.preferences(signal)
      if (signal.aborted) return
      this.setData({
        replyEnabled: prefs.reply_enabled,
        likeEnabled: prefs.like_enabled,
      })
    } catch (error) {
      if (!signal.aborted) this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) this.setData({ loading: false })
    }
  },

  async onToggle(e: WechatMiniprogram.SwitchChange) {
    const key = e.currentTarget.dataset.key as 'reply_enabled' | 'like_enabled' | undefined
    if (!key || this.data.saving || this.data.loading || this.data.error) return
    const current = pageAction(this)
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
      if (!current()) return
      this.setData({
        replyEnabled: saved.reply_enabled,
        likeEnabled: saved.like_enabled,
      })
    } catch (error) {
      if (!current()) return
      this.setData({ replyEnabled: prevReply, likeEnabled: prevLike })
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (current()) this.setData({ saving: false })
    }
  },
}, { title: t => t.settings.notifications })
