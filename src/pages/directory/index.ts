import type { DirectoryItem, DirectoryKind, DirectorySort } from '@stuhelper/sdk/academic'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

type StudyTab = DirectoryKind | 'resource'

interface ResourceRow {
  id: string
  title: string
  ext: string
  extClass: string
  meta: string
  tags: string[]
}

function extClassOf(ext: string): string {
  const low = ext.toLowerCase()
  if (low === 'pdf') return 'file-pdf'
  if (low === 'ppt' || low === 'pptx') return 'file-pptx'
  if (low === 'zip' || low === 'rar' || low === '7z') return 'file-zip'
  if (low === 'doc' || low === 'docx') return 'file-docx'
  return 'file-other'
}

function mapResource(item: ResourceItem, locale: string): ResourceRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const dl = typeof item.download_count === 'number' ? `${item.download_count}次下载` : ''
  const courseName = typeof cur?.metadata?.associations?.course_name === 'string'
    ? cur.metadata.associations.course_name
    : ''
  return {
    id: item.id,
    title: cur?.metadata.title || item.id,
    ext,
    extClass: extClassOf(ext),
    meta: [cat, size, dl, courseName].filter(Boolean).join(' · '),
    tags: Array.isArray(cur?.metadata.tags) ? cur.metadata.tags.slice(0, 3) : [],
  }
}

Page({
  data: {
    ...pageLocaleData(),
    ...defaultNavMetrics(),
    tab: 'course' as StudyTab,
    query: '',
    sort: 'hot' as DirectorySort,
    sorts: [] as Array<{ id: DirectorySort; label: string }>,
    categories: [] as Array<{ id: string; label: string }>,
    selectedCategory: '',
    items: [] as DirectoryItem[],
    resources: [] as ResourceRow[],
    loading: false,
    error: '',
  },

  onShow() {
    const loc = pageLocaleData()
    const pending = wx.getStorageSync('stuhelper.dir_tab') as string | undefined
    if (pending === 'course' || pending === 'teacher' || pending === 'resource') {
      wx.removeStorageSync('stuhelper.dir_tab')
      this.setData({ tab: pending })
    }
    this.setData({
      ...loc,
      ...getNavMetrics(),
      sorts: [
        { id: 'hot', label: loc.t.directory.sortHot },
        { id: 'recommend', label: loc.t.directory.sortRecommend },
        { id: 'reviews', label: loc.t.directory.sortReviews },
        { id: 'name', label: loc.t.directory.sortName },
      ],
    })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(1)
    void this.load()
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    const next = e.currentTarget.dataset.tab as StudyTab | undefined
    if (!next || next === this.data.tab) return
    this.setData({ tab: next, error: '' })
    void this.load()
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
  },

  onClearQuery() {
    this.setData({ query: '' })
    void this.load()
  },

  onSearchConfirm() {
    void this.load()
  },

  onSelectSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as DirectorySort | undefined
    if (!sort || sort === this.data.sort) return
    this.setData({ sort })
    void this.load()
  },

  onSelectCategory(e: WechatMiniprogram.TouchEvent) {
    const cat = String(e.currentTarget.dataset.cat ?? '')
    if (cat === this.data.selectedCategory) return
    this.setData({ selectedCategory: cat })
    void this.load()
  },

  onReload() {
    void this.load()
  },

  async load() {
    const rt = getRuntime()
    this.setData({ loading: true, error: '' })
    try {
      if (this.data.tab === 'resource') {
        const [cats, page] = await Promise.all([
          this.data.categories.length > 0
            ? Promise.resolve(null)
            : rt.resources.categories().catch(() => []),
          rt.resources.list({
            category_id: this.data.selectedCategory || undefined,
            query: this.data.query.trim() || undefined,
            limit: 30,
          }),
        ])
        const patch: Record<string, unknown> = {
          resources: page.items.map((item) => mapResource(item, this.data.locale)),
        }
        if (cats) {
          patch.categories = cats.map((c) => ({ id: c.id, label: localCategoryName(c.names, this.data.locale) }))
        }
        this.setData(patch)
      } else {
        const res = await rt.academic.directory({
          kind: this.data.tab,
          q: this.data.query.trim() || undefined,
          sort: this.data.sort,
          limit: 30,
        })
        this.setData({ items: res.items })
      }
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  onOpenItem(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    const target = this.data.tab === 'teacher'
      ? `/packages/academic/teacher/index?id=${encodeURIComponent(id)}`
      : `/packages/academic/course/index?id=${encodeURIComponent(id)}`
    wx.navigateTo({ url: target })
  },

  onOpenSchedule() {
    wx.navigateTo({ url: '/pages/schedule/index' })
  },

  onOpenResource(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (!id) return
    wx.navigateTo({ url: `/packages/resources/detail/index?id=${encodeURIComponent(id)}` })
  },

  async onPullDownRefresh() {
    await this.load()
    wx.stopPullDownRefresh()
  },
})
