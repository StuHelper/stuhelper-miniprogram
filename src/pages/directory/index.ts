import type { DirectoryItem, DirectoryKind, DirectorySort } from '@stuhelper/sdk/academic'
import { errorCode } from '@stuhelper/sdk/errors'
import { pageLocaleData } from '../../i18n/index'
import { getRuntime } from '../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    kind: 'course' as DirectoryKind,
    sort: 'hot' as DirectorySort,
    q: '',
    items: [] as DirectoryItem[],
    next: '',
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.tabs.directory })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(1)
    if (this.data.items.length === 0 && !this.data.loading) {
      void this.loadPage(true)
    }
  },

  onReachBottom() {
    if (this.data.next && !this.data.loading) {
      void this.loadPage(false)
    }
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ q: e.detail.value })
  },

  onSearch() {
    void this.loadPage(true)
  },

  onSelectKind(e: WechatMiniprogram.TouchEvent) {
    const kind = e.currentTarget.dataset.kind as DirectoryKind
    if (kind === this.data.kind) return
    this.setData({ kind, items: [], next: '' })
    void this.loadPage(true)
  },

  onSelectSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as DirectorySort
    if (sort === this.data.sort) return
    this.setData({ sort })
    void this.loadPage(true)
  },

  onLoadMore() {
    if (this.data.next && !this.data.loading) {
      void this.loadPage(false)
    }
  },

  async loadPage(reset: boolean) {
    this.setData({ loading: true, error: '' })
    try {
      const rt = getRuntime()
      const page = await rt.academic.directory({
        kind: this.data.kind,
        sort: this.data.sort,
        q: this.data.q.trim() || undefined,
        after: reset ? undefined : (this.data.next || undefined),
        limit: 20,
      })
      this.setData({
        items: reset ? page.items : [...this.data.items, ...page.items],
        next: page.next ?? '',
      })
    } catch (error) {
      const code = errorCode(error)
      this.setData({
        error: code === 'unauthenticated' ? this.data.t.app.loginRequired : this.data.t.app.unavailable,
      })
    } finally {
      this.setData({ loading: false })
    }
  },

  onOpenItem(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const target = this.data.kind === 'course'
      ? `/packages/academic/course/index?id=${encodeURIComponent(id)}`
      : `/packages/academic/teacher/index?id=${encodeURIComponent(id)}`
    wx.navigateTo({ url: target })
  },
})
