import { showClosedProfile } from '../../../services/closed-profile'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError, buildApiError } from '@stuhelper/sdk/errors'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { guardPassHeader } from '@stuhelper/sdk/guard'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import {
  bindRateLimitCountdown,
  formatGuardErrorMessage,
  hasActiveGuardChallenge,
  parseRetryAfterHeader,
} from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

function readJsonTempFile(filePath: string | undefined): unknown {
  if (!filePath || typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') {
    return null
  }
  try {
    const raw = wx.getFileSystemManager().readFileSync(filePath, 'utf8')
    return typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

function extClassOf(ext: string): string {
  const low = ext.toLowerCase()
  if (low === 'pdf') return 'file-pdf'
  if (low === 'ppt' || low === 'pptx') return 'file-pptx'
  if (low === 'zip' || low === 'rar' || low === '7z') return 'file-zip'
  if (low === 'doc' || low === 'docx') return 'file-docx'
  return 'file-other'
}

interface ResourceFileRow {
  fileVersionId: string
  filename: string
  fileSize: string
  ext: string
  extClass: string
}

interface ResourceDetailPageState {
  reqSeq: number
  controller?: AbortController
  activeDownloadController?: AbortController
  suspendedByGuard: boolean
  stopCooldown?: () => void
}

const resDetailStates = new WeakMap<object, ResourceDetailPageState>()

function resDetailStateOf(page: object): ResourceDetailPageState {
  let state = resDetailStates.get(page)
  if (!state) {
    state = { reqSeq: 0, suspendedByGuard: false }
    resDetailStates.set(page, state)
  }
  return state
}

Page({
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
    const loc = pageLocaleData()
    const st = resDetailStateOf(this)
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.resources.title })
    st.stopCooldown?.()
    st.stopCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (state) => {
      const t = this.data.t
      this.setData({
        rateLimitSeconds: state.retryAfterSeconds,
        rateLimitText: state.active
          ? t.guard.rateLimited.replace('{seconds}', String(state.retryAfterSeconds))
          : '',
      })
    })
    if (st.suspendedByGuard && (st.controller || this.data.downloading)) {
      st.suspendedByGuard = false
      return
    }
    if (this.data.resourceId) void this.load()
  },

  onHide() {
    const st = resDetailStateOf(this)
    st.stopCooldown?.()
    st.stopCooldown = undefined
    if (hasActiveGuardChallenge()) {
      st.suspendedByGuard = true
      return
    }
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
    st.activeDownloadController?.abort()
    st.activeDownloadController = undefined
  },

  onUnload() {
    const st = resDetailStateOf(this)
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
    st.activeDownloadController?.abort()
    st.activeDownloadController = undefined
    st.stopCooldown?.()
    st.stopCooldown = undefined
  },

  async load() {
    const rt = getRuntime()
    const st = resDetailStateOf(this)
    st.controller?.abort()
    const controller = new AbortController()
    st.controller = controller
    const reqId = ++st.reqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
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
        controller.signal,
      )
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return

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
        const favMap = await rt.favorites.lookup('resource', [item.id], controller.signal).catch(() => new Map<string, Favorite>())
        if (reqId === st.reqSeq && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(item.id) ?? null })
        }
      }
    } catch (error) {
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ item: null, error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
      if (reqId === st.reqSeq) {
        this.setData({ loading: false })
      }
    }
  },

  async onPreviewOrDownload(e?: WechatMiniprogram.TouchEvent) {
    if (this.data.downloading || !this.data.downloadAllowed || this.data.rateLimitSeconds > 0) return
    const rt = getRuntime()
    const st = resDetailStateOf(this)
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

    st.activeDownloadController?.abort()
    const pageAbort = new AbortController()
    st.activeDownloadController = pageAbort
    const combinedAbort = new AbortController()
    const forwardAbort = () => combinedAbort.abort()
    if (scopeSignal.aborted || pageAbort.signal.aborted) {
      combinedAbort.abort()
    } else {
      scopeSignal.addEventListener('abort', forwardAbort, { once: true })
      pageAbort.signal.addEventListener('abort', forwardAbort, { once: true })
    }

    this.setData({ downloading: true })

    try {
      const tempFilePath = await rt.guard.execute<string>(
        (passToken) =>
          new Promise<string>((resolve, reject) => {
            if (combinedAbort.signal.aborted || rt.getScopeEpoch() !== startEpoch) {
              reject(new ApiError('cancelled'))
              return
            }
            const token = rt.tokens.getToken()
            const header: Record<string, string> = {
              'X-StuHelper-Client': rt.getGuardClientType(),
            }
            if (token) header.Authorization = `Bearer ${token}`
            if (passToken) header[guardPassHeader] = passToken
            let responseHeaders: Record<string, string> = {}
            let settled = false
            const taskRef: { current?: WechatMiniprogram.DownloadTask } = {}

            const onAbort = () => {
              if (settled) return
              settled = true
              try {
                taskRef.current?.abort?.()
              } catch {
                // Ignore abort errors on already-finished tasks.
              }
              reject(new ApiError('cancelled'))
            }
            const cleanup = () => {
              combinedAbort.signal.removeEventListener('abort', onAbort)
            }
            combinedAbort.signal.addEventListener('abort', onAbort, { once: true })

            taskRef.current = wx.downloadFile({
              url,
              header,
              success: (res) => {
                if (settled) return
                settled = true
                cleanup()
                if (combinedAbort.signal.aborted || rt.getScopeEpoch() !== startEpoch) {
                  reject(new ApiError('cancelled'))
                  return
                }
                if (res.statusCode === 200) {
                  resolve(res.tempFilePath)
                  return
                }
                const problem = readJsonTempFile(res.tempFilePath)
                const retryAfterHeader = findHeader(responseHeaders, 'retry-after')
                if (res.statusCode === 401) {
                  rt.beginAuthTransition()
                  rt.tokens.clearToken()
                  rt.session.invalidate()
                  void rt.clearAccountCaches()
                  reject(buildApiError(401, problem, { retryAfterHeader }))
                  return
                }
                if (res.statusCode === 429) {
                  const err = buildApiError(429, problem, { retryAfterHeader })
                  const headerSec = parseRetryAfterHeader(retryAfterHeader)
                  if (headerSec) rt.rateLimit.recordSeconds(headerSec)
                  else rt.rateLimit.record(err)
                  reject(err)
                  return
                }
                reject(buildApiError(res.statusCode, problem, { retryAfterHeader }))
              },
              fail: () => {
                if (settled) return
                settled = true
                cleanup()
                reject(new ApiError(combinedAbort.signal.aborted ? 'cancelled' : 'network'))
              },
            })
            taskRef.current?.onHeadersReceived?.((ev) => {
              if (ev && ev.header && typeof ev.header === 'object') {
                responseHeaders = ev.header as Record<string, string>
              }
            })
          }),
        { category: 'resource.download', signal: combinedAbort.signal },
      )

      if (combinedAbort.signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      wx.openDocument({
        filePath: tempFilePath,
        showMenu: true,
        fail: () => wx.showToast({ title: t.resources.unsupportedOpen, icon: 'none' }),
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
      scopeSignal.removeEventListener('abort', forwardAbort)
      pageAbort.signal.removeEventListener('abort', forwardAbort)
      if (st.activeDownloadController === pageAbort) st.activeDownloadController = undefined
      this.setData({ downloading: false })
    }
  },

  async onToggleFavorite() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      if (this.data.favorite) {
        await rt.favorites.remove(this.data.favorite.id, { revision: this.data.favorite.revision }, createIdempotencyKey())
        this.setData({ favorite: null })
      } else {
        const created = await rt.favorites.add({ kind: 'resource', target_id: this.data.resourceId }, createIdempotencyKey())
        this.setData({ favorite: created })
      }
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(rt.scope()) })
    } catch (error) {
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },

  onOpenCourse() {
    if (!this.data.courseId) return
    wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(this.data.courseId)}` })
  },
})
