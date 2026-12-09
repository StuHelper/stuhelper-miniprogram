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

let resDetailReqSeq = 0
let resDetailController: AbortController | undefined
let activeDownloadController: AbortController | undefined
let resDetailSuspendedByGuard = false
let stopResCooldown: (() => void) | undefined

Page({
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
    const resourceId = decodeURIComponent(query.id || '')
    this.setData({ resourceId })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.resources.title })
    stopResCooldown?.()
    stopResCooldown = bindRateLimitCountdown(getRuntime().rateLimit, (state) => {
      const t = this.data.t
      this.setData({
        rateLimitSeconds: state.retryAfterSeconds,
        rateLimitText: state.active
          ? t.guard.rateLimited.replace('{seconds}', String(state.retryAfterSeconds))
          : '',
      })
    })
    if (resDetailSuspendedByGuard && (resDetailController || this.data.downloading)) {
      resDetailSuspendedByGuard = false
      return
    }
    if (this.data.resourceId) void this.load()
  },

  onHide() {
    stopResCooldown?.()
    stopResCooldown = undefined
    if (hasActiveGuardChallenge()) {
      resDetailSuspendedByGuard = true
      return
    }
    resDetailSuspendedByGuard = false
    resDetailController?.abort()
    resDetailController = undefined
    activeDownloadController?.abort()
    activeDownloadController = undefined
  },

  onUnload() {
    resDetailSuspendedByGuard = false
    resDetailController?.abort()
    resDetailController = undefined
    activeDownloadController?.abort()
    activeDownloadController = undefined
    stopResCooldown?.()
    stopResCooldown = undefined
  },

  async load() {
    const rt = getRuntime()
    resDetailController?.abort()
    const controller = new AbortController()
    resDetailController = controller
    const reqId = ++resDetailReqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== resDetailReqSeq || rt.getScopeEpoch() !== startEpoch) return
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
      if (reqId !== resDetailReqSeq || rt.getScopeEpoch() !== startEpoch) return

      const cur = item.current
      const filename = cur?.file?.filename || item.id
      const ext = fileExtension(filename)
      const assoc = cur?.metadata.associations
      const rawItem = item as unknown as Record<string, unknown>
      const downloadAllowed = rawItem.download_allowed !== false
      this.setData({
        item,
        title: cur?.metadata.title || item.id,
        description: cur?.metadata.description || '',
        filename,
        fileSize: formatBytes(cur?.file?.size),
        ext,
        extClass: extClassOf(ext),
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
        if (reqId === resDetailReqSeq && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(item.id) ?? null })
        }
      }
    } catch (error) {
      if (reqId !== resDetailReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ item: null, error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (resDetailController === controller) resDetailController = undefined
      if (reqId === resDetailReqSeq) {
        this.setData({ loading: false })
      }
    }
  },

  async onPreviewOrDownload() {
    if (this.data.downloading || !this.data.downloadAllowed || this.data.rateLimitSeconds > 0) return
    const rt = getRuntime()
    const t = this.data.t
    const startEpoch = rt.getScopeEpoch()
    const scopeSignal = rt.getScopeSignal()
    const downloadPath = rt.resources.downloadPath(this.data.resourceId)
    const url = `${rt.baseUrl}${downloadPath}`

    activeDownloadController?.abort()
    const pageAbort = new AbortController()
    activeDownloadController = pageAbort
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
      if (activeDownloadController === pageAbort) activeDownloadController = undefined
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
