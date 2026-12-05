import type { DirectoryItem, DirectoryKind, DirectorySort } from '@stuhelper/sdk/academic'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../i18n/index'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { getRuntime } from '../../services/runtime'

type StudyTab = DirectoryKind | 'resource'

interface CourseViewItem {
  id: string
  name: string
  category: string
  metaLine: string
  recommendPercent: number
  highScore: boolean
}

interface TeacherViewItem {
  id: string
  name: string
  department: string
  avatarChar: string
  avatarStyle: string
  recommendPercent: number
  reviewCount: number
  highScore: boolean
}

interface ResourceRow {
  id: string
  title: string
  ext: string
  extClass: string
  meta: string
  tags: string[]
}

const teacherGradients = [
  'linear-gradient(135deg, #2d5bff 0%, #5b8cff 100%)',
  'linear-gradient(135deg, #4f46e5 0%, #818cf8 100%)',
  'linear-gradient(135deg, #0d9488 0%, #2dd4bf 100%)',
  'linear-gradient(135deg, #ea580c 0%, #fb923c 100%)',
  'linear-gradient(135deg, #db2777 0%, #f472b6 100%)',
  'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)',
]

function hashIndex(text: string, mod: number): number {
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  }
  return hash % mod
}

function mapCourse(item: DirectoryItem, reviewsSuffix: string): CourseViewItem {
  const raw = item as Record<string, unknown>
  const credits = typeof raw.credits === 'number' ? `${raw.credits}学分` : ''
  const category = typeof raw.category === 'string' ? raw.category : ''
  const parts = [
    item.code || '',
    credits,
    item.department_name || '',
    `${item.review_count || 0}${reviewsSuffix}`,
  ].filter(Boolean)
  const pct = typeof item.recommend_percent === 'number' ? item.recommend_percent : 0
  return {
    id: item.id,
    name: item.name,
    category,
    metaLine: parts.join(' · '),
    recommendPercent: pct,
    highScore: pct >= 90,
  }
}

function mapTeacher(item: DirectoryItem): TeacherViewItem {
  const trimmed = (item.name || '').trim()
  const pct = typeof item.recommend_percent === 'number' ? item.recommend_percent : 0
  return {
    id: item.id,
    name: trimmed || item.id,
    department: item.department_name || '校内教师',
    avatarChar: trimmed.slice(0, 1).toUpperCase() || '师',
    avatarStyle: teacherGradients[hashIndex(item.id || trimmed, teacherGradients.length)] ?? 'linear-gradient(135deg, #2d5bff 0%, #5b8cff 100%)',
    recommendPercent: pct,
    reviewCount: item.review_count || 0,
    highScore: pct >= 90,
  }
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
    courses: [] as CourseViewItem[],
    teachers: [] as TeacherViewItem[],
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
      } else if (this.data.tab === 'teacher') {
        const res = await rt.academic.directory({
          kind: 'teacher',
          q: this.data.query.trim() || undefined,
          sort: this.data.sort,
          limit: 30,
        })
        this.setData({ teachers: res.items.map((item) => mapTeacher(item)) })
      } else {
        const res = await rt.academic.directory({
          kind: 'course',
          q: this.data.query.trim() || undefined,
          sort: this.data.sort,
          limit: 30,
        })
        const suffix = this.data.t.directory.reviewsCount
        this.setData({ courses: res.items.map((item) => mapCourse(item, suffix)) })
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
