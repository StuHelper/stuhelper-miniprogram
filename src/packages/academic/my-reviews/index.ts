import type { ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

let myRevReqSeq = 0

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
    const reqId = ++myRevReqSeq
    if (rt.session.state.state === 'loading') {
      await rt.session.reload()
    }
    if (reqId !== myRevReqSeq) return
    const startEpoch = rt.getScopeEpoch()

    const capStatus = await rt.ensureCapabilities()
    if (reqId !== myRevReqSeq || rt.getScopeEpoch() !== startEpoch) return
    const loc = pageLocaleData()
    if (capStatus === 'error') {
      this.setData({ error: loc.t.app.unavailable, items: [] })
      return
    }
    if (!rt.hasCapability(feature.reviews)) {
      this.setData({ error: loc.t.app.moduleDisabled, items: [] })
      return
    }
    if (rt.session.state.state !== 'member') {
      this.setData({ error: loc.t.app.loginRequired, items: [] })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const page = await rt.academic.myEntries({ limit: 30 })
      if (reqId !== myRevReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ items: page.items })
    } catch (error) {
      if (reqId !== myRevReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ error: formatGuardErrorMessage(error, rt.rateLimit), items: [] })
    } finally {
      if (reqId === myRevReqSeq) {
        this.setData({ loading: false })
      }
    }
  },
})
