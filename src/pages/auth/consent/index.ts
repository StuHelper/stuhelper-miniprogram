import { ApiError } from '@stuhelper/sdk/errors'
import type { LegalConsentStatus } from '@stuhelper/sdk/session'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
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
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.auth.consentTitle })
    void this.loadStatus()
  },

  async loadStatus() {
    try {
      const status = await getRuntime().session.api.consentStatus()
      if (!status.required) {
        await getRuntime().session.reload()
        if (getRuntime().session.state.state !== 'member') {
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
      this.setData({ error: this.data.t.app.unavailable })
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
    if (!status || this.data.submitting) return
    this.setData({ submitting: true, error: '' })
    const rt = getRuntime()
    try {
      if (this.data.termsRequired && this.data.termsChecked) {
        await rt.session.api.acceptDocument('terms', status.documents.terms)
      }
      if (this.data.privacyRequired && this.data.privacyChecked) {
        await rt.session.api.acceptDocument('privacy', status.documents.privacy)
      }
      await rt.session.reload()
      if (rt.session.state.state !== 'member') {
        this.setData({ error: this.data.t.app.unavailable })
        return
      }
      wx.switchTab({ url: '/pages/home/index' })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'consent_version_changed') {
        await this.loadStatus()
      }
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ submitting: false })
    }
  },
})
