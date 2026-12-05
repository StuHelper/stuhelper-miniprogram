import type { LegalDocument } from '@stuhelper/sdk/legal'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    slug: 'terms',
    doc: null as LegalDocument | null,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    const slug = query.slug ? decodeURIComponent(query.slug) : 'terms'
    this.setData({ slug })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    void this.loadDocument()
  },

  async loadDocument() {
    this.setData({ loading: true, error: '' })
    try {
      const doc = await getRuntime().legal.current(this.data.slug, this.data.locale)
      this.setData({ doc })
      if (doc.title) wx.setNavigationBarTitle({ title: doc.title })
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },
})
