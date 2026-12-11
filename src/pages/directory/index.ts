import type { DirectoryKind, DirectorySort } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName, type ResourceCategory, type ResourceItem } from '@stuhelper/sdk/resources'
import { onLocaleReady, pageLocaleData, type Messages } from '../../i18n/index'
import { bindRateLimitCountdown, hasActiveGuardChallenge, recordRateLimitOrFormatError } from '../../services/guard'
import { defaultNavMetrics, getNavMetrics } from '../../services/layout'
import { normalizeDirectoryItem } from '../../services/mappers'
import { getRuntime } from '../../services/runtime'

type StudyTab = DirectoryKind | 'resource'

interface CourseViewItem {
  id: string
  name: string
  category: string
  metaLine: string
  recommendPercent: number | null
  recommendationLabel: string
  highScore: boolean
}

interface TeacherViewItem {
  id: string
  name: string
  department: string
  avatarChar: string
  avatarStyle: string
  recommendPercent: number | null
  recommendationLabel: string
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

function mapCourse(raw: unknown, t: Messages): CourseViewItem | null {
  const item = normalizeDirectoryItem(raw, 'course', t)
  if (!item.id) return null
  const credits = item.credits !== null ? `${item.credits} ${t.common.creditsUnit}` : ''
  const parts = [
    item.code,
    credits,
    item.departmentName,
    `${item.reviewCount} ${t.directory.reviewsCount}`,
  ].filter(Boolean)
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    metaLine: parts.join(' · '),
    recommendPercent: item.recommendPercent,
    recommendationLabel: item.recommendationLabel,
    highScore: item.recommendPercent !== null && item.recommendPercent >= 90,
  }
}

function mapTeacher(raw: unknown, t: Messages): TeacherViewItem | null {
  const item = normalizeDirectoryItem(raw, 'teacher', t)
  if (!item.id) return null
  const trimmed = item.name.trim()
  return {
    id: item.id,
    name: trimmed || item.id,
    department: item.departmentName || t.common.campusTeacher,
    avatarChar: trimmed.slice(0, 1).toUpperCase() || t.common.teacherShort,
    avatarStyle: teacherGradients[hashIndex(item.id || trimmed, teacherGradients.length)] ?? 'linear-gradient(135deg, #2d5bff 0%, #5b8cff 100%)',
    recommendPercent: item.recommendPercent,
    recommendationLabel: item.recommendationLabel,
    reviewCount: item.reviewCount,
    highScore: item.recommendPercent !== null && item.recommendPercent >= 90,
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

function mapResource(item: ResourceItem, locale: string, t: Messages): ResourceRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const dl = typeof item.download_count === 'number' ? `${item.download_count} ${t.resources.downloads}` : ''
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

let dirReqSeq = 0
let dirController: AbortController | undefined
let dirSuspendedByGuard = false
let stopDirCooldown: (() => void) | undefined
let stopDirLocale: (() => void) | undefined
let rawDirCourses: unknown[] = []
let rawDirTeachers: unknown[] = []
let rawDirResources: ResourceItem[] = []
let rawDirCategories: ResourceCategory[] = []
let dirNextCursor = ''
let dirLoadingMore = false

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
    rateLimitSeconds: 0,
    rateLimitText: '',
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
      ...(rawDirCategories.length > 0
        ? { categories: rawDirCategories.map((c) => ({ id: c.id, label: localCategoryName(c.names, loc.locale) })) }
        : {}),
    })
    const tabBar = this.getTabBar?.() as { syncLocale?: (selected: number) => void } | undefined
    tabBar?.syncLocale?.(1)
    stopDirLocale?.()
    stopDirLocale = onLocaleReady(() => {
      const fresh = pageLocaleData()
      const sec = this.data.rateLimitSeconds
      this.setData({
        ...fresh,
        sorts: [
          { id: 'hot', label: fresh.t.directory.sortHot },
          { id: 'recommend', label: fresh.t.directory.sortRecommend },
          { id: 'reviews', label: fresh.t.directory.sortReviews },
          { id: 'name', label: fresh.t.directory.sortName },
        ],
        categories: rawDirCategories.map((c) => ({ id: c.id, label: localCategoryName(c.names, fresh.locale) })),
        courses: rawDirCourses
          .map((item) => mapCourse(item, fresh.t))
          .filter((item): item is CourseViewItem => item !== null),
        teachers: rawDirTeachers
          .map((item) => mapTeacher(item, fresh.t))
          .filter((item): item is TeacherViewItem => item !== null),
        resources: rawDirResources.map((item) => mapResource(item, fresh.locale, fresh.t)),
        rateLimitText: sec > 0 ? fresh.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
      tabBar?.syncLocale?.(1)
    })
    stopDirCooldown?.()
    stopDirCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (state) => {
      const sec = state.retryAfterSeconds
      this.setData({
        rateLimitSeconds: sec,
        rateLimitText: sec > 0 ? this.data.t.guard.rateLimited.replace('{seconds}', String(sec)) : '',
      })
    })
    if (dirSuspendedByGuard && dirController) {
      dirSuspendedByGuard = false
      return
    }
    void this.load()
  },

  onHide() {
    stopDirLocale?.()
    stopDirLocale = undefined
    stopDirCooldown?.()
    stopDirCooldown = undefined
    if (hasActiveGuardChallenge()) {
      dirSuspendedByGuard = true
      return
    }
    dirSuspendedByGuard = false
    dirController?.abort()
    dirController = undefined
  },

  onUnload() {
    dirSuspendedByGuard = false
    dirController?.abort()
    dirController = undefined
    rawDirCourses = []
    rawDirTeachers = []
    rawDirResources = []
    rawDirCategories = []
    stopDirLocale?.()
    stopDirLocale = undefined
    stopDirCooldown?.()
    stopDirCooldown = undefined
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const next = e.currentTarget.dataset.tab as StudyTab | undefined
    if (!next || next === this.data.tab) return
    this.setData({ tab: next, error: '' })
    void this.load()
  },

  onQueryInput(e: WechatMiniprogram.Input) {
    this.setData({ query: e.detail.value })
  },

  onClearQuery() {
    if (this.data.rateLimitSeconds > 0) return
    this.setData({ query: '' })
    void this.load()
  },

  onSearchConfirm() {
    if (this.data.rateLimitSeconds > 0) return
    void this.load()
  },

  onSelectSort(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const sort = e.currentTarget.dataset.sort as DirectorySort | undefined
    if (!sort || sort === this.data.sort) return
    this.setData({ sort })
    void this.load()
  },

  onSelectCategory(e: WechatMiniprogram.TouchEvent) {
    if (this.data.rateLimitSeconds > 0) return
    const cat = String(e.currentTarget.dataset.cat ?? '')
    if (cat === this.data.selectedCategory) return
    this.setData({ selectedCategory: cat })
    void this.load()
  },

  onReload() {
    if (this.data.rateLimitSeconds > 0) return
    void this.load()
  },

  async load() {
    const rt = getRuntime()
    dirController?.abort()
    const controller = new AbortController()
    dirController = controller
    const reqId = ++dirReqSeq
    dirNextCursor = ''
    dirLoadingMore = false
    const startEpoch = rt.getScopeEpoch()

    // Freeze query parameters before async work so stale responses cannot mismatch current UI.
    const tab = this.data.tab
    const q = this.data.query.trim() || undefined
    const sort = this.data.sort
    const selectedCategory = this.data.selectedCategory || undefined
    const loc = pageLocaleData()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
      if (capStatus === 'error') {
        this.setData({ courses: [], teachers: [], resources: [], error: loc.t.app.unavailable })
        return
      }
      const scope = rt.scope()
      const schoolId = rt.getSchoolId() ?? undefined

      if (tab === 'resource') {
        if (!rt.hasCapability(feature.resources)) {
          this.setData({ resources: [], error: loc.t.app.moduleDisabled })
          return
        }
        const [cats, page] = await Promise.all([
          this.data.categories.length > 0
            ? Promise.resolve(null)
            : rt.fetchScoped(
                queryKeys.resources.categories(scope),
                (signal) => rt.resources.categories(signal),
                staleTimes.dictionaries,
                controller.signal,
              ).catch(() => []),
          rt.fetchScoped(
            queryKeys.resources.list(scope, {
              category_id: selectedCategory,
              query: q,
              school_id: schoolId,
              limit: 30,
            }),
            (signal) =>
              rt.resources.list(
                {
                  category_id: selectedCategory,
                  query: q,
                  school_id: schoolId,
                  limit: 30,
                },
                signal,
              ),
            staleTimes.feed,
            controller.signal,
          ),
        ])
        if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
        const freshLoc = pageLocaleData()
        rawDirResources = page.items
        dirNextCursor = page.next_cursor || ''
        const patch: Record<string, unknown> = {
          resources: page.items.map((item) => mapResource(item, freshLoc.locale, freshLoc.t)),
        }
        if (cats) {
          rawDirCategories = cats
          patch.categories = cats.map((c) => ({ id: c.id, label: localCategoryName(c.names, freshLoc.locale) }))
        }
        this.setData(patch)
      } else if (tab === 'teacher') {
        if (!rt.hasCapability('catalog.directory')) {
          this.setData({ teachers: [], error: loc.t.app.moduleDisabled })
          return
        }
        const params = {
          kind: 'teacher' as const,
          q,
          sort,
          school_id: schoolId,
          limit: 30,
        }
        const res = await rt.fetchScoped(
          queryKeys.catalog.directory(scope, params),
          (signal) => rt.academic.directory(params, signal),
          staleTimes.directory,
          controller.signal,
        )
        if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
        const freshLoc = pageLocaleData()
        rawDirTeachers = res.items
        dirNextCursor = (res as { next_cursor?: string; next?: string }).next_cursor || (res as { next?: string }).next || ''
        this.setData({
          teachers: res.items
            .map((item) => mapTeacher(item, freshLoc.t))
            .filter((item): item is TeacherViewItem => item !== null),
        })
      } else {
        if (!rt.hasCapability('catalog.directory')) {
          this.setData({ courses: [], error: loc.t.app.moduleDisabled })
          return
        }
        const params = {
          kind: 'course' as const,
          q,
          sort,
          school_id: schoolId,
          limit: 30,
        }
        const res = await rt.fetchScoped(
          queryKeys.catalog.directory(scope, params),
          (signal) => rt.academic.directory(params, signal),
          staleTimes.directory,
          controller.signal,
        )
        if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
        const freshLoc = pageLocaleData()
        rawDirCourses = res.items
        dirNextCursor = (res as { next_cursor?: string; next?: string }).next_cursor || (res as { next?: string }).next || ''
        this.setData({
          courses: res.items
            .map((item) => mapCourse(item, freshLoc.t))
            .filter((item): item is CourseViewItem => item !== null),
        })
      }
    } catch (error) {
      if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
      const clearPatch = tab === 'resource'
        ? { resources: [] }
        : tab === 'teacher'
          ? { teachers: [] }
          : { courses: [] }
      if (tab === 'resource') rawDirResources = []
      else if (tab === 'teacher') rawDirTeachers = []
      else rawDirCourses = []
      this.setData({ ...clearPatch, error: recordRateLimitOrFormatError(error, rt.rateLimit) })
    } finally {
      if (dirController === controller) dirController = undefined
      if (reqId === dirReqSeq) {
        this.setData({ loading: false })
      }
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

  async onReachBottom() {
    if (this.data.loading || dirLoadingMore || !dirNextCursor || this.data.rateLimitSeconds > 0) return
    const rt = getRuntime()
    const tab = this.data.tab
    const q = this.data.query.trim() || undefined
    const sort = this.data.sort
    const schoolId = rt.getSchoolId() ?? undefined
    const selectedCategory = this.data.selectedCategory || undefined
    const cursor = dirNextCursor
    const startEpoch = rt.getScopeEpoch()
    const reqId = dirReqSeq
    dirLoadingMore = true
    try {
      const freshLoc = pageLocaleData()
      if (tab === 'resource') {
        const page = await rt.resources.list({
          category_id: selectedCategory,
          query: q,
          school_id: schoolId,
          cursor,
          limit: 30,
        })
        if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
        dirNextCursor = page.next_cursor || ''
        rawDirResources = [...rawDirResources, ...page.items]
        this.setData({
          resources: rawDirResources.map((item) => mapResource(item, freshLoc.locale, freshLoc.t)),
        })
      } else {
        const kind: DirectoryKind = tab === 'teacher' ? 'teacher' : 'course'
        const res = await rt.academic.directory({ kind, q, sort, school_id: schoolId, cursor, limit: 30 })
        if (reqId !== dirReqSeq || rt.getScopeEpoch() !== startEpoch) return
        dirNextCursor = (res as { next_cursor?: string; next?: string }).next_cursor || (res as { next?: string }).next || ''
        if (kind === 'teacher') {
          rawDirTeachers = [...rawDirTeachers, ...res.items]
          this.setData({
            teachers: rawDirTeachers
              .map((item) => mapTeacher(item, freshLoc.t))
              .filter((item): item is TeacherViewItem => item !== null),
          })
        } else {
          rawDirCourses = [...rawDirCourses, ...res.items]
          this.setData({
            courses: rawDirCourses
              .map((item) => mapCourse(item, freshLoc.t))
              .filter((item): item is CourseViewItem => item !== null),
          })
        }
      }
    } catch {
      // Keep already-loaded items on pagination failure; user can scroll again to retry.
    } finally {
      if (reqId === dirReqSeq) {
        dirLoadingMore = false
      }
    }
  },

  async onPullDownRefresh() {
    if (this.data.rateLimitSeconds === 0) {
      await this.load()
    }
    wx.stopPullDownRefresh()
  },
})
