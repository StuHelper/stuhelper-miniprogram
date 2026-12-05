import type { VerificationCredential, VerificationSummary } from '@stuhelper/sdk/verification'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    summary: null as VerificationSummary | null,
    credentials: [] as VerificationCredential[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.account.verification })
    void this.loadStatus()
  },

  async loadStatus() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const [summary, credentials] = await Promise.all([
        rt.verification.summary(),
        rt.verification.credentials().catch(() => [] as VerificationCredential[]),
      ])
      this.setData({ summary, credentials })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
