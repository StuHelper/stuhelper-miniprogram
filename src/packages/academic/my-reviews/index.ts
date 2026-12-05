import type { ReviewView } from '@stuhelper/sdk/academic'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    items: [] as ReviewView[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.academic.myReviews })
    void this.loadEntries()
  },

  async loadEntries() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      this.setData({ error: this.data.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.academic.myEntries({ limit: 30 })
      this.setData({ items: page.items })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
