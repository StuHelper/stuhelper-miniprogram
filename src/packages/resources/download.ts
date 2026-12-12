import { ApiError, buildApiError } from '@stuhelper/sdk/errors'
import { guardPassHeader } from '@stuhelper/sdk/guard'
import { parseRetryAfterHeader } from '../../services/guard'
import type { Runtime } from '../../services/runtime'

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


export function downloadResource(rt: Runtime, url: string, signal: AbortSignal) {
  const startEpoch = rt.getScopeEpoch()
  return rt.guard.execute<string>(
    (passToken) =>
      new Promise<string>((resolve, reject) => {
        if (signal.aborted || rt.getScopeEpoch() !== startEpoch) {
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
          signal.removeEventListener('abort', onAbort)
        }
        signal.addEventListener('abort', onAbort, { once: true })

        taskRef.current = wx.downloadFile({
          url,
          header,
          success: (res) => {
            if (settled) return
            settled = true
            cleanup()
            if (signal.aborted || rt.getScopeEpoch() !== startEpoch) {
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
            reject(new ApiError(signal.aborted ? 'cancelled' : 'network'))
          },
        })
        taskRef.current?.onHeadersReceived?.((ev) => {
          if (ev && ev.header && typeof ev.header === 'object') {
            responseHeaders = ev.header as Record<string, string>
          }
        })
      }),
    { category: 'resource.download', signal: signal },
  )
}
