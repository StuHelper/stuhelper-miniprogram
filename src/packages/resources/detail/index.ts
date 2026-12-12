import { RequestController } from '../../../services/abort'
import { combineSignals } from '../../../services/runtime-batch'
import { toggleFavorite } from '../../../services/favorite'
import { extClassOf } from '../../../services/resource-view'
import { registerPage, beginRead, pageAction, isVisible } from '../../../services/page'
import { showClosedProfile } from '../../../services/closed-profile'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError } from '@stuhelper/sdk/errors'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { downloadResource } from '../download'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import {
  formatGuardErrorMessage,
  hasActiveGuardChallenge,
} from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface ResourceFileRow {
  fileVersionId: string
  filename: string
  fileSize: string
  ext: string
  extClass: string
}

const downloads = new WeakMap<object, AbortController>()

registerPage({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    resourceId: '',
    item: null as ResourceItem | null,
    title: '',
    description: '',
    filename: '',
    fileSize: '',
    ext: 'FILE',
    extClass: 'file-other',
    files: [] as ResourceFileRow[],
    selectedFileVersionId: '',
    categoryName: '',
    downloads: 0,
    downloadAllowed: false,
    favoritesEnabled: false,
    rateLimitSeconds: 0,
    rateLimitText: '',
    tags: [] as string[],
    courseId: '',
    courseName: '',
    savingFavorite: false,
    favorite: null as Favorite | null,
    loading: false,
    downloading: false,
    error: '',
  },

  onLoad(query: Record<string, string>) {
    const resourceId = safeDecodeURIComponent(query.id)
    this.setData({ resourceId })
  },

  onShow() {
    if (this.data.resourceId) void this.load()
  },

  onHide() {
    if (hasActiveGuardChallenge()) return
    downloads.get(this)?.abort()
    this.setData({ downloading: false })
  },

  onUnload() { downloads.get(this)?.abort() },

  async load() {
    const rt = getRuntime()
    const signal = beginRead(this)
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading' && rt.tokens.getToken()) await rt.session.reload()
      if (signal.aborted) return
      const capStatus = await rt.ensureCapabilities()
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      const loc = pageLocaleData()
      if (capStatus === 'error') {
        this.setData({ item: null, error: loc.t.app.unavailable })
        return
      }
      if (!rt.hasCapability(feature.resources)) {
        this.setData({ item: null, error: loc.t.app.moduleDisabled })
        return
      }
      const scope = rt.scope()
      const favoritesEnabled = rt.hasCapability(feature.favorites)
      const item = await rt.fetchScoped(
        queryKeys.resources.detail(scope, this.data.resourceId),
        (signal) => rt.resources.item(this.data.resourceId, signal),
        staleTimes.detail,
        signal,
      )
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return

      const cur = item.current
      const rawCur = cur as unknown as {
        files?: Array<{ id?: string; file_version_id?: string; filename?: string; size?: number }>
      } | undefined
      const multiFiles: ResourceFileRow[] = Array.isArray(rawCur?.files) && rawCur.files.length > 0
        ? rawCur.files.map((entry, idx) => {
            const name = entry.filename || `${item.id}-${idx + 1}`
            const fExt = fileExtension(name)
            return {
              fileVersionId: entry.file_version_id || entry.id || '',
              filename: name,
              fileSize: formatBytes(entry.size),
              ext: fExt,
              extClass: extClassOf(fExt),
            }
          })
        : []
      const primary = multiFiles[0]
      const filename = primary?.filename || cur?.file?.filename || item.id
      const ext = primary?.ext || fileExtension(filename)
      const fileSize = primary?.fileSize || formatBytes(cur?.file?.size)
      const assoc = cur?.metadata.associations
      const rawItem = item as unknown as Record<string, unknown>
      const downloadAllowed = rawItem.download_allowed !== false
      this.setData({
        item,
        title: cur?.metadata.title || item.id,
        description: cur?.metadata.description || '',
        filename,
        fileSize,
        ext,
        extClass: extClassOf(ext),
        files: multiFiles,
        selectedFileVersionId: primary?.fileVersionId || '',
        categoryName: localCategoryName(cur?.category?.names, loc.locale),
        downloads: item.download_count ?? 0,
        downloadAllowed,
        favoritesEnabled,
        tags: Array.isArray(cur?.metadata.tags) ? cur.metadata.tags : [],
        courseId: typeof assoc?.course_id === 'string' ? assoc.course_id : '',
        courseName: typeof assoc?.course_name === 'string' ? assoc.course_name : '',
      })
      if (rt.session.state.state === 'member' && favoritesEnabled) {
        const favMap = await rt.favorites.lookup('resource', [item.id], signal).catch(() => new Map<string, Favorite>())
        if (!signal.aborted && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(item.id) ?? null })
        }
      }
    } catch (error) {
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ item: null, error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) {
        this.setData({ loading: false })
      }
    }
  },

  async onPreviewOrDownload(e?: WechatMiniprogram.TouchEvent) {
    if (this.data.downloading || !this.data.downloadAllowed || this.data.rateLimitSeconds > 0) return
    const rt = getRuntime()
    const current = pageAction(this)
    const t = this.data.t
    const startEpoch = rt.getScopeEpoch()
    const scopeSignal = rt.getScopeSignal()
    const datasetVersion = (e?.currentTarget?.dataset as { fileVersionId?: string } | undefined)?.fileVersionId
    const fileVersionId = datasetVersion || this.data.selectedFileVersionId
    const baseDownloadPath = rt.resources.downloadPath(this.data.resourceId)
    const downloadPath = fileVersionId
      ? `${baseDownloadPath}?file_version_id=${encodeURIComponent(fileVersionId)}`
      : baseDownloadPath
    const url = `${rt.baseUrl}${downloadPath}`

    downloads.get(this)?.abort()
    const pageAbort = new RequestController()
    downloads.set(this, pageAbort)
    const combinedAbort = combineSignals([scopeSignal, pageAbort.signal])
    this.setData({ downloading: true })

    try {
      const tempFilePath = await downloadResource(rt, url, combinedAbort.signal)

      if (combinedAbort.signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      wx.openDocument({
        filePath: tempFilePath,
        showMenu: true,
        fail: () => current() && isVisible(this) && wx.showToast({ title: t.resources.unsupportedOpen, icon: 'none' }),
      })
    } catch (error) {
      if (combinedAbort.signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      const msg = error instanceof ApiError && error.code === 'network'
        ? t.resources.downloadFailed
        : error instanceof ApiError && error.status === 403 && !error.isChallengeRequired
          ? t.resources.downloadDenied
          : formatGuardErrorMessage(error, rt.rateLimit)
      wx.showToast({ title: msg, icon: 'none' })
    } finally {
      combinedAbort.cleanup()
      if (downloads.get(this) === pageAbort) {
        downloads.delete(this)
        if (current()) this.setData({ downloading: false })
      }
    }
  },

  onToggleFavorite() {
    return toggleFavorite(this, 'resource', this.data.resourceId)
  },

  onOpenCourse() {
    if (!this.data.courseId) return
    wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(this.data.courseId)}` })
  },
}, { cooldown: true, title: t => t.resources.title, preserve: ['resourceId'] })
