import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { communityMediaUrl } from '@stuhelper/sdk/community'
import { ApiError, buildApiError } from '@stuhelper/sdk/errors'
import { guardPassHeader } from '@stuhelper/sdk/guard'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { parseRetryAfterHeader } from './guard'
import type { Runtime } from './runtime'

export type CommunityMediaPurpose = 'community_post_image' | 'boya_material_image'

const MAX_UPLOAD_BYTES = 16 * 1024 * 1024
const MAX_CACHE_ENTRIES = 120
const READY_STATES = new Set(['awaiting_approval', 'approved', 'ready', 'verifying'])
const FINISHED_STATES = new Set(['cancelled', 'expired', 'rejected', 'deleting', 'deleted'])

const downloadedMediaCache = new Map<string, string>()
const inflightDownloads = new Map<string, Promise<string>>()

export function clearCommunityMediaCache(): void {
  downloadedMediaCache.clear()
  inflightDownloads.clear()
}

function cacheKey(epoch: number, refId: string): string {
  return `${epoch}:${refId}`
}

function setBoundedCache(key: string, localPath: string): void {
  if (downloadedMediaCache.has(key)) downloadedMediaCache.delete(key)
  downloadedMediaCache.set(key, localPath)
  while (downloadedMediaCache.size > MAX_CACHE_ENTRIES) {
    const oldest = downloadedMediaCache.keys().next().value
    if (oldest !== undefined) downloadedMediaCache.delete(oldest)
    else break
  }
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
  const target = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v)
  }
  return undefined
}

function readJsonTempFile(filePath?: string): unknown {
  if (!filePath) return undefined
  try {
    const text = wx.getFileSystemManager().readFileSync(filePath, 'utf8')
    if (typeof text !== 'string' || !text.trim()) return undefined
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

export function guessImageContentType(filePath: string): string {
  const low = filePath.toLowerCase()
  if (low.endsWith('.png')) return 'image/png'
  if (low.endsWith('.webp')) return 'image/webp'
  if (low.endsWith('.gif')) return 'image/gif'
  return 'image/jpeg'
}

function fileBaseName(filePath: string, contentType: string): string {
  const parts = filePath.split(/[\\/]/)
  const last = parts[parts.length - 1] ?? ''
  if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return last
  const ext = contentType === 'image/png'
    ? 'png'
    : contentType === 'image/webp'
      ? 'webp'
      : contentType === 'image/gif'
        ? 'gif'
        : 'jpg'
  return `upload.${ext}`
}

/**
 * Downloads a protected community/boya image reference using authenticated `wx.downloadFile`
 * with Guard challenge replay, 401 session teardown, 429 rate-limit recording, and per-scope caching.
 */
export async function downloadCommunityMedia(
  rt: Runtime,
  refId: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!refId) throw new ApiError('invalid_input')
  const startEpoch = rt.getScopeEpoch()
  const key = cacheKey(startEpoch, refId)
  const cached = downloadedMediaCache.get(key)
  if (cached) return cached

  const inflight = inflightDownloads.get(key)
  if (inflight) return inflight

  const base = rt.baseUrl.replace(/\/+$/, '')
  const url = `${base}${communityMediaUrl(refId)}`

  const promise: Promise<string> = (async () => {
    const scopeSignal = rt.getScopeSignal()
    const combinedAbort = new AbortController()
    const relayAbort = () => combinedAbort.abort()
    if (signal?.aborted || scopeSignal.aborted) {
      throw new ApiError('cancelled')
    }
    signal?.addEventListener('abort', relayAbort, { once: true })
    scopeSignal.addEventListener('abort', relayAbort, { once: true })

    try {
      const localPath = await rt.guard.execute<string>((passToken) => new Promise<string>((resolve, reject) => {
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
            // Ignore abort errors on already-settled tasks.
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
            if (res.statusCode === 200 && res.tempFilePath) {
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
      }))

      if (rt.getScopeEpoch() !== startEpoch) {
        throw new ApiError('cancelled')
      }
      setBoundedCache(key, localPath)
      return localPath
    } finally {
      signal?.removeEventListener('abort', relayAbort)
      scopeSignal.removeEventListener('abort', relayAbort)
      inflightDownloads.delete(key)
    }
  })()

  inflightDownloads.set(key, promise)
  return promise
}

interface MediaVersionReceipt {
  id: string
  upload_id: string
  state: string
  reused?: boolean
  error_code?: string
}

interface MediaIntakeReceipt {
  mode: string
  reason?: string
}

function parseMediaVersion(value: unknown): MediaVersionReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('incompatible')
  }
  const obj = value as Record<string, unknown>
  if (typeof obj.upload_id !== 'string' || typeof obj.state !== 'string') {
    throw new ApiError('incompatible')
  }
  return {
    id: typeof obj.id === 'string' ? obj.id : obj.upload_id,
    upload_id: obj.upload_id,
    state: obj.state,
    reused: typeof obj.reused === 'boolean' ? obj.reused : undefined,
    error_code: typeof obj.error_code === 'string' ? obj.error_code : undefined,
  }
}

function parseMediaIntake(value: unknown): MediaIntakeReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('incompatible')
  }
  const obj = value as Record<string, unknown>
  if (typeof obj.mode !== 'string') {
    throw new ApiError('incompatible')
  }
  return {
    mode: obj.mode,
    reason: typeof obj.reason === 'string' ? obj.reason : undefined,
  }
}

function compressImage(src: string, quality: number): Promise<string> {
  return new Promise((resolve) => {
    if (typeof wx.compressImage !== 'function') {
      resolve(src)
      return
    }
    wx.compressImage({
      src,
      quality,
      success: (res) => resolve(res.tempFilePath || src),
      fail: () => resolve(src),
    })
  })
}

function readFileBytes(filePath: string): Uint8Array {
  const raw = wx.getFileSystemManager().readFileSync(filePath)
  if (!(raw instanceof ArrayBuffer) || raw.byteLength === 0) {
    throw new ApiError('invalid_input')
  }
  return new Uint8Array(raw)
}

/**
 * Reads a local image bounded to `maxBytes` (default 1.9 MiB for `/boya/qr-decode`),
 * compressing via `wx.compressImage` when an original screenshot exceeds the cap.
 */
export async function readBoundedImageForQrDecode(
  tempFilePath: string,
  maxBytes = 1_900_000,
): Promise<{ bytes: Uint8Array; contentType: string; filePath: string }> {
  let targetPath = tempFilePath
  let bytes = readFileBytes(targetPath)
  if (bytes.byteLength > maxBytes) {
    targetPath = await compressImage(targetPath, 70)
    bytes = readFileBytes(targetPath)
  }
  if (bytes.byteLength > maxBytes) {
    targetPath = await compressImage(targetPath, 45)
    bytes = readFileBytes(targetPath)
  }
  if (bytes.byteLength > maxBytes) {
    throw new ApiError('capacity_exceeded')
  }
  return {
    bytes,
    contentType: guessImageContentType(targetPath),
    filePath: targetPath,
  }
}

/**
 * Uploads a local image through the standard 3-step media pipeline
 * (`intake` -> `POST /api/v1/media/uploads` -> `GET` status -> `PUT .../content`)
 * and returns the uploaded media version ID.
 */
export async function uploadCommunityMedia(
  rt: Runtime,
  tempFilePath: string,
  purpose: CommunityMediaPurpose,
  signal?: AbortSignal,
): Promise<string> {
  let targetPath = tempFilePath
  let bytes = readFileBytes(targetPath)
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    targetPath = await compressImage(targetPath, 75)
    bytes = readFileBytes(targetPath)
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ApiError('capacity_exceeded')
  }

  const contentType = guessImageContentType(targetPath)
  const filename = fileBaseName(targetPath, contentType)
  const digest = bytesToHex(sha256(bytes))

  const intake = await rt.http.json(
    `/api/v1/media/profiles/${encodeURIComponent(purpose)}/intake`,
    parseMediaIntake,
    { query: { size: bytes.byteLength }, signal },
  )
  if (intake.mode === 'paused') {
    throw new ApiError(intake.reason || 'unavailable')
  }

  let version = await rt.http.json(
    '/api/v1/media/uploads',
    parseMediaVersion,
    {
      method: 'POST',
      body: {
        reuse_existing: true,
        purpose,
        filename,
        content_type: contentType,
        size: bytes.byteLength,
        sha256: digest,
      },
      key: createIdempotencyKey(),
      signal,
    },
  )

  version = await rt.http.json(
    `/api/v1/media/uploads/${encodeURIComponent(version.upload_id)}`,
    parseMediaVersion,
    { signal },
  )

  if (!READY_STATES.has(version.state) && !FINISHED_STATES.has(version.state)) {
    if (version.reused) {
      throw new ApiError('reuse_pending')
    }
    version = await rt.http.json(
      `/api/v1/media/uploads/${encodeURIComponent(version.upload_id)}/content`,
      parseMediaVersion,
      {
        method: 'PUT',
        bytes,
        headers: { 'Content-Type': 'application/octet-stream' },
        key: createIdempotencyKey(),
        timeout: 60_000,
        signal,
      },
    )
  }

  if (!READY_STATES.has(version.state)) {
    throw new ApiError(version.error_code || 'unavailable')
  }
  return version.id
}
