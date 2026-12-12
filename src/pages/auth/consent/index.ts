import { registerPage, beginRead, pageAction, isVisible } from '../../../services/page'
import { ApiError } from '@stuhelper/sdk/errors'
import type { LegalConsentStatus } from '@stuhelper/sdk/session'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

registerPage({
  data: {
    ...pageLocaleData(),
    status: null as LegalConsentStatus | null,
    termsRequired: false,
    privacyRequired: false,
    termsChecked: false,
    privacyChecked: false,
    submitting: false,
    error: '',
  },

  onShow() {
    if (!this.data.submitting) void this.loadStatus()
  },

  async loadStatus() {
    const signal = beginRead(this)
    const rt = getRuntime()
    try {
      const status = await rt.session.api.consentStatus(signal)
      if (signal.aborted) return
      if (!status.required) {
        await rt.session.reload()
        if (signal.aborted) return
        if (rt.session.state.state !== 'member' || rt.session.state.unavailable) {
          this.setData({ error: this.data.t.app.unavailable })
          return
        }
        wx.switchTab({ url: '/pages/home/index' })
        return
      }
      this.setData({
        status,
        termsRequired: status.documents.terms.required,
        privacyRequired: status.documents.privacy.required,
        termsChecked: false,
        privacyChecked: false,
        error: '',
      })
    } catch {
      if (!signal.aborted) this.setData({ status: null, error: this.data.t.app.unavailable })
    }
  },

  onToggleTerms() {
    this.setData({ termsChecked: !this.data.termsChecked })
  },

  onTogglePrivacy() {
    this.setData({ privacyChecked: !this.data.privacyChecked })
  },

  onReadDoc(e: WechatMiniprogram.TouchEvent) {
    const slug = e.currentTarget.dataset.slug as string | undefined
    if (slug) wx.navigateTo({ url: `/packages/account/legal/index?slug=${encodeURIComponent(slug)}` })
  },

  async onAccept() {
    const status = this.data.status
    if (!status || this.data.submitting ||
      (status.documents.terms.required && !this.data.termsChecked) ||
      (status.documents.privacy.required && !this.data.privacyChecked)) return
    const current = pageAction(this)
    this.setData({ submitting: true, error: '' })
    const rt = getRuntime()
    try {
      if (status.documents.terms.required) {
        await rt.session.api.acceptDocument('terms', status.documents.terms)
        if (!current()) return
      }
      if (status.documents.privacy.required) {
        await rt.session.api.acceptDocument('privacy', status.documents.privacy)
        if (!current()) return
      }
      await rt.session.reload()
      if (!current() || !isVisible(this)) return
      if (rt.session.state.state !== 'member' || rt.session.state.unavailable) {
        this.setData({ error: this.data.t.app.unavailable })
        return
      }
      wx.switchTab({ url: '/pages/home/index' })
    } catch (error) {
      if (!current()) return
      if (error instanceof ApiError && error.code === 'consent_version_changed') {
        await this.loadStatus()
      }
      if (current()) this.setData({ error: this.data.t.app.unavailable })
    } finally {
      if (current()) this.setData({ submitting: false })
    }
  },
}, { title: t => t.auth.consentTitle })
