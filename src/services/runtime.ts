import { AcademicClient } from '@stuhelper/sdk/academic'
import {
  createCatalogObjectBatcher,
  createPublicProfileBatcher,
  createReviewSummaryBatcher,
  type CatalogBatchObject,
  type PublicProfileBatchSummary,
  type ReviewBatchSummary,
} from '@stuhelper/sdk/batch'
import { CapabilitiesStore, PlatformApi } from '@stuhelper/sdk/capabilities'
import { createSdkClient, type SdkClient } from '@stuhelper/sdk/domains/client'
import { ApiError } from '@stuhelper/sdk/errors'
import { FavoritesClient } from '@stuhelper/sdk/favorites'
import type { ChallengeHandler, GuardChallengeCoordinator } from '@stuhelper/sdk/guard'
import { LegalClient } from '@stuhelper/sdk/legal'
import { NotificationsClient, type NotificationBox } from '@stuhelper/sdk/notifications'
import {
  clearScopeQueries,
  createScopedQueryClient,
  normalizeScope,
  resetAccountCache,
  staleTimes,
  type QueryScope,
} from '@stuhelper/sdk/query-keys'
import { ResourcesClient } from '@stuhelper/sdk/resources'
import { SessionApi, SessionMachine } from '@stuhelper/sdk/session'
import {
  EtagMemoryCache,
  HttpClient,
  segment,
  type Transport,
} from '@stuhelper/sdk/transport'
import {
  createWechatTransport,
  type WechatRequestFn,
  type WechatTokenStore,
} from '@stuhelper/sdk/transport/wechat'
import { VerificationClient } from '@stuhelper/sdk/verification'
import { getLocale } from '../i18n/index'
import { createMiniProgramGuard, RateLimitTracker } from './guard'
import {
  createWxStorage,
  PENDING_BIND_KEY,
  resolveApiBase,
  resolveCaptchaUrl,
  SCHOOL_ID_KEY,
  TOKEN_KEY,
  type KeyValueStore,
} from './storage'

export type ScopedQueryClient = ReturnType<typeof createScopedQueryClient>
export type CatalogObjectBatcher = ReturnType<typeof createCatalogObjectBatcher>
export type ReviewSummaryBatcher = ReturnType<typeof createReviewSummaryBatcher>
export type PublicProfileBatcher = ReturnType<typeof createPublicProfileBatcher>

export interface RuntimeBatchers {
  readonly catalogObjects: CatalogObjectBatcher
  readonly courseReviewSummaries: ReviewSummaryBatcher
  readonly teacherReviewSummaries: ReviewSummaryBatcher
  readonly publicProfiles: PublicProfileBatcher
}

export interface NotificationPreferences {
  reply_enabled: boolean
  like_enabled: boolean
}

export interface UnreadCountReceipt {
  count: number
  by_box?: Record<string, number>
  by_type?: Record<string, number>
}

export interface Runtime {
  readonly baseUrl: string
  readonly storage: KeyValueStore
  readonly tokens: Required<WechatTokenStore>
  readonly sdk: SdkClient
  readonly http: HttpClient
  readonly etagCache: EtagMemoryCache
  readonly guard: GuardChallengeCoordinator
  readonly rateLimit: RateLimitTracker
  readonly queryClient: ScopedQueryClient
  readonly capabilities: CapabilitiesStore
  readonly session: SessionMachine
  readonly academic: AcademicClient
  readonly favorites: FavoritesClient
  readonly legal: LegalClient
  readonly notifications: NotificationsClient
  readonly resources: ResourcesClient
  readonly verification: VerificationClient
  readonly batchers: RuntimeBatchers
  getAuthEpoch(): number
  beginAuthTransition(): number
  getScopeEpoch(): number
  getScopeSignal(): AbortSignal
  getGuardClientType(): 'web' | 'wechat_miniprogram'
  getSchoolId(): string | null
  setSchoolId(schoolId: string | null): Promise<void>
  scope(): QueryScope
  ensureCapabilities(): Promise<'ready' | 'error'>
  hasCapability(...required: string[]): boolean
  clearAccountCaches(): Promise<void>
  fetchScoped<T>(
    queryKey: readonly unknown[],
    queryFn: (signal: AbortSignal) => Promise<T>,
    staleTime?: number,
    externalSignal?: AbortSignal,
  ): Promise<T>
  getUnreadSummary(signal?: AbortSignal): Promise<UnreadCountReceipt>
  markNotificationRead(id: string, signal?: AbortSignal): Promise<UnreadCountReceipt>
  markAllNotificationsRead(box?: NotificationBox, signal?: AbortSignal): Promise<UnreadCountReceipt>
  getNotificationPreferences(signal?: AbortSignal): Promise<NotificationPreferences>
  setNotificationPreferences(prefs: Partial<NotificationPreferences>, signal?: AbortSignal): Promise<NotificationPreferences>
  getUnreadNotifications(): number
  setUnreadNotifications(count: number): void
}

export interface CreateRuntimeOptions {
  baseUrl?: string
  captchaUrl?: string
  schoolId?: string | null
  storage?: KeyValueStore
  request?: WechatRequestFn
  transport?: Transport
  onChallenge?: ChallengeHandler
  batchWindowMs?: number
  now?: () => number
}

function combineSignals(signals: Array<AbortSignal | undefined>): { signal: AbortSignal; cleanup: () => void } {
  const active = signals.filter((s): s is AbortSignal => Boolean(s))
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  for (const s of active) {
    if (s.aborted) {
      controller.abort()
      return { signal: controller.signal, cleanup: () => {} }
    }
    s.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const s of active) s.removeEventListener('abort', onAbort)
    },
  }
}

function parseLookupItems<T>(value: unknown): { items: T[]; missing_ids?: string[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { items: [] }
  }
  const obj = value as Record<string, unknown>
  const items = Array.isArray(obj.items) ? (obj.items as T[]) : []
  const missing = Array.isArray(obj.missing_ids)
    ? obj.missing_ids.filter((id): id is string => typeof id === 'string')
    : undefined
  return missing ? { items, missing_ids: missing } : { items }
}

function parsePreferences(value: unknown): NotificationPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('incompatible')
  }
  const obj = value as Record<string, unknown>
  if (typeof obj.reply_enabled !== 'boolean' || typeof obj.like_enabled !== 'boolean') {
    throw new ApiError('incompatible')
  }
  return {
    reply_enabled: obj.reply_enabled,
    like_enabled: obj.like_enabled,
  }
}

function parseUnreadReceipt(value: unknown): UnreadCountReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('incompatible')
  }
  const obj = value as Record<string, unknown>
  const count = typeof obj.count === 'number' && Number.isFinite(obj.count)
    ? obj.count
    : (typeof obj.total === 'number' && Number.isFinite(obj.total) ? obj.total : null)
  if (count === null) throw new ApiError('incompatible')
  return {
    count,
    by_box: obj.by_box && typeof obj.by_box === 'object' ? (obj.by_box as Record<string, number>) : undefined,
    by_type: obj.by_type && typeof obj.by_type === 'object' ? (obj.by_type as Record<string, number>) : undefined,
  }
}

function buildBatchers(
  sdk: SdkClient,
  epoch: number,
  getEpoch: () => number,
  scopeSignal: AbortSignal,
  windowMs?: number,
): RuntimeBatchers {
  const opts = windowMs !== undefined ? { windowMs } : undefined
  const runScoped = async <T>(
    signal: AbortSignal,
    exec: (combined: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (epoch !== getEpoch() || scopeSignal.aborted || signal.aborted) {
      throw new ApiError('cancelled')
    }
    const { signal: combined, cleanup } = combineSignals([scopeSignal, signal])
    try {
      const result = await exec(combined)
      if (epoch !== getEpoch() || scopeSignal.aborted) {
        throw new ApiError('cancelled')
      }
      return result
    } finally {
      cleanup()
    }
  }

  return {
    catalogObjects: createCatalogObjectBatcher(
      (ids, signal) =>
        runScoped(signal, async (combined) => {
          const data = await sdk.call(
            sdk.catalog.client.GET('/api/v1/catalog/objects/lookup', {
              params: { query: { ids: ids.join(',') } },
              signal: combined,
            }),
          )
          return parseLookupItems<CatalogBatchObject>(data)
        }),
      opts,
    ),
    courseReviewSummaries: createReviewSummaryBatcher(
      (ids, signal) =>
        runScoped(signal, async (combined) => {
          const data = await sdk.call(
            sdk.reviews.client.GET('/api/v1/reviews/summaries', {
              params: { query: { kind: 'course', ids: ids.join(',') } },
              signal: combined,
            }),
          )
          return parseLookupItems<ReviewBatchSummary>(data)
        }),
      opts,
    ),
    teacherReviewSummaries: createReviewSummaryBatcher(
      (ids, signal) =>
        runScoped(signal, async (combined) => {
          const data = await sdk.call(
            sdk.reviews.client.GET('/api/v1/reviews/summaries', {
              params: { query: { kind: 'teacher', ids: ids.join(',') } },
              signal: combined,
            }),
          )
          return parseLookupItems<ReviewBatchSummary>(data)
        }),
      opts,
    ),
    publicProfiles: createPublicProfileBatcher(
      (ids, signal) =>
        runScoped(signal, async (combined) => {
          const data = await sdk.call(
            sdk.profiles.client.GET('/api/v1/profiles/lookup', {
              params: { query: { ids: ids.join(',') } },
              signal: combined,
            }),
          )
          return parseLookupItems<PublicProfileBatchSummary>(data)
        }),
      opts,
    ),
  }
}

export function createRuntime(options: CreateRuntimeOptions = {}): Runtime {
  const storage = options.storage ?? createWxStorage()
  const baseUrl = (options.baseUrl ?? resolveApiBase(storage)).replace(/\/+$/, '')
  const captchaUrl = options.captchaUrl ?? resolveCaptchaUrl(storage)
  let activeSchoolId: string | null =
    options.schoolId !== undefined
      ? (options.schoolId?.trim() || null)
      : (storage.get(SCHOOL_ID_KEY)?.trim() || null)
  let unreadNotifications = 0
  let authEpoch = 1
  let tokenEpoch = 1
  let scopeEpoch = 1
  let scopeController = new AbortController()

  const ref: { session?: SessionMachine; sdk?: SdkClient; http?: HttpClient; batchers?: RuntimeBatchers; guard?: GuardChallengeCoordinator } = {}

  const tokens: Required<WechatTokenStore> = {
    getToken: () => storage.get(TOKEN_KEY),
    setToken: (token: string) => {
      const prev = storage.get(TOKEN_KEY)
      storage.set(TOKEN_KEY, token)
      if (prev !== token) {
        tokenEpoch++
        ref.guard?.clearPass()
      }
    },
    clearToken: () => {
      const prev = storage.get(TOKEN_KEY)
      storage.remove(TOKEN_KEY)
      if (prev !== null && prev !== '') {
        tokenEpoch++
        ref.guard?.clearPass()
      }
    },
  }

  const scope = (): QueryScope => ({
    principalId: ref.session?.state.session?.profile.id ?? null,
    schoolId: activeSchoolId,
  })

  const queryClient = createScopedQueryClient()
  const rateLimit = new RateLimitTracker(options.now)
  const etagCache = new EtagMemoryCache({
    maxEntries: 256,
    scopeKey: () => normalizeScope(scope()).join('\0'),
  })
  const guard = createMiniProgramGuard({
    getHttp: () => {
      if (!ref.http) throw new Error('HttpClient not initialized')
      return ref.http
    },
    getCaptchaUrl: () => captchaUrl,
    onChallenge: options.onChallenge,
    now: options.now,
  })
  ref.guard = guard

  const requestFn: WechatRequestFn = options.request ?? ((opts) => wx.request({
    url: opts.url,
    method: opts.method as WechatMiniprogram.RequestOption['method'],
    header: opts.header,
    data: opts.data,
    timeout: opts.timeout,
    dataType: opts.dataType,
    responseType: opts.responseType,
    success: (res) => opts.success({ statusCode: res.statusCode, header: res.header as Record<string, string>, data: res.data }),
    fail: (err) => opts.fail({ errMsg: err.errMsg }),
  }))

  const getGuardClientType = (): 'web' | 'wechat_miniprogram' =>
    captchaUrl.trim().length > 0 ? 'web' : 'wechat_miniprogram'

  const rawTransport = options.transport ?? createWechatTransport({
    baseUrl,
    tokenStore: tokens,
    guardPassStore: guard,
    request: requestFn,
  })
  const transport: Transport = (req) =>
    rawTransport({
      ...req,
      headers: {
        ...req.headers,
        'X-StuHelper-Client': getGuardClientType(),
      },
    })
  transport.getScopeKey = () => `${authEpoch}:${tokenEpoch}:${scopeEpoch}`

  const rotateScopeController = () => {
    scopeEpoch++
    const prev = scopeController
    scopeController = new AbortController()
    prev.abort()
    if (ref.sdk) {
      ref.batchers = buildBatchers(
        ref.sdk,
        scopeEpoch,
        () => scopeEpoch,
        scopeController.signal,
        options.batchWindowMs,
      )
    }
  }

  const resetCachesSync = () => {
    rotateScopeController()
    etagCache.clear()
    guard.clearPass()
    rateLimit.clear()
    unreadNotifications = 0
  }

  const clearAccountCaches = async () => {
    storage.remove(PENDING_BIND_KEY)
    storage.remove(SCHOOL_ID_KEY)
    activeSchoolId = null
    resetCachesSync()
    await resetAccountCache(queryClient)
  }

  const sdk = createSdkClient({
    // When host JS runtime lacks global `URL` (e.g. older WeChat Mini Program JSC), use relative paths so
    // SDK's normalizeRelativeApiUrl short-circuits without calling `new URL()`, while Node/browser keeps absolute Request URLs.
    baseUrl: typeof globalThis.URL === 'function' ? undefined : '',
    transport,
    client: 'miniprogram',
    guard,
    etagCache,
    defaultHeaders: () => ({ 'Accept-Language': getLocale(storage) }),
    onUnavailable: () => ref.session?.revalidate(true),
    onDenied: (status) => {
      if (status === 401) {
        authEpoch++
        tokens.clearToken()
        void clearAccountCaches()
        ref.session?.invalidate()
      } else {
        ref.session?.revalidate(false)
      }
    },
  })
  const http = sdk.http
  ref.sdk = sdk
  ref.http = http
  ref.batchers = buildBatchers(
    sdk,
    scopeEpoch,
    () => scopeEpoch,
    scopeController.signal,
    options.batchWindowMs,
  )

  const setSchoolId = async (next: string | null) => {
    const normalized = next?.trim() || null
    if (normalized === activeSchoolId) return
    const previousScope = scope()
    activeSchoolId = normalized
    if (normalized) {
      storage.set(SCHOOL_ID_KEY, normalized)
    } else {
      storage.remove(SCHOOL_ID_KEY)
    }
    rotateScopeController()
    etagCache.clear()
    guard.clearPass()
    await clearScopeQueries(queryClient, previousScope)
  }

  const sessionApi = new SessionApi(http)
  const sessionMachine = new SessionMachine(sessionApi, {
    onClearAccountData: () => {
      void clearAccountCaches()
    },
  })
  ref.session = sessionMachine

  // Keep active school scope synchronized with the authenticated account's authoritative content_school_id.
  sessionMachine.subscribe((snap) => {
    if (snap.state !== 'member' || !snap.session) return
    const raw = snap.session as unknown as Record<string, unknown>
    const sessionSchool = typeof raw.content_school_id === 'string' ? raw.content_school_id.trim() : ''
    if (!sessionSchool || sessionSchool === activeSchoolId) return
    if (activeSchoolId === null) {
      // Initial cold-start hydration: adopt the account's school without aborting initial page loads.
      activeSchoolId = sessionSchool
      storage.set(SCHOOL_ID_KEY, sessionSchool)
    } else {
      void setSchoolId(sessionSchool)
    }
  })

  const capabilities = new CapabilitiesStore(new PlatformApi(http))

  const ensureCapabilities = async (): Promise<'ready' | 'error'> => {
    const status = capabilities.state.status
    if (status === 'idle' || status === 'loading' || status === 'error') {
      await capabilities.load()
    }
    return capabilities.state.status === 'ready' ? 'ready' : 'error'
  }

  const hasCapability = (...required: string[]): boolean => {
    return capabilities.state.status === 'ready' && capabilities.has(...required)
  }

  const runtime: Runtime = {
    baseUrl,
    storage,
    tokens,
    sdk,
    http,
    etagCache,
    guard,
    rateLimit,
    queryClient,
    capabilities,
    session: sessionMachine,
    academic: new AcademicClient(http),
    favorites: new FavoritesClient(http),
    legal: new LegalClient(http),
    notifications: new NotificationsClient(http),
    resources: new ResourcesClient(http),
    verification: new VerificationClient(http),
    get batchers(): RuntimeBatchers {
      return ref.batchers!
    },
    getAuthEpoch: () => authEpoch,
    beginAuthTransition: () => {
      authEpoch++
      return authEpoch
    },
    getScopeEpoch: () => scopeEpoch,
    getScopeSignal: () => scopeController.signal,
    getGuardClientType,
    getSchoolId: () => activeSchoolId,
    setSchoolId,
    scope,
    ensureCapabilities,
    hasCapability,
    clearAccountCaches,
    fetchScoped<T>(
      queryKey: readonly unknown[],
      queryFn: (signal: AbortSignal) => Promise<T>,
      staleTime: number = staleTimes.feed,
      externalSignal?: AbortSignal,
    ): Promise<T> {
      // Reject immediately BEFORE dispatching fetchQuery if caller's signal is already aborted.
      if (externalSignal?.aborted) {
        return Promise.reject(new ApiError('cancelled'))
      }
      const startEpoch = scopeEpoch
      const activeScopeSignal = scopeController.signal
      // Bind shared TanStack queryFn to scope signal + TanStack's own signal (not ephemeral
      // caller signal) so re-running the same queryKey never poisons a shared in-flight promise.
      const fetchPromise = queryClient.fetchQuery({
        queryKey,
        queryFn: async ({ signal }) => {
          const { signal: combined, cleanup } = combineSignals([activeScopeSignal, signal])
          try {
            if (startEpoch !== scopeEpoch || combined.aborted) {
              throw new ApiError('cancelled')
            }
            const result = await queryFn(combined)
            if (startEpoch !== scopeEpoch || combined.aborted) {
              throw new ApiError('cancelled')
            }
            return result
          } finally {
            cleanup()
          }
        },
        staleTime,
      })

      if (!externalSignal) return fetchPromise
      return new Promise<T>((resolve, reject) => {
        let settled = false
        const onAbort = () => {
          if (settled) return
          settled = true
          // Swallow late rejection from the detached shared query so no unhandledRejection fires.
          fetchPromise.catch(() => {})
          reject(new ApiError('cancelled'))
        }
        externalSignal.addEventListener('abort', onAbort, { once: true })
        fetchPromise.then(
          (val) => {
            if (settled) return
            settled = true
            externalSignal.removeEventListener('abort', onAbort)
            resolve(val)
          },
          (err) => {
            if (settled) return
            settled = true
            externalSignal.removeEventListener('abort', onAbort)
            reject(err)
          },
        )
      })
    },
    getUnreadSummary(signal?: AbortSignal) {
      return http.json('/api/v1/notifications/unread-count', parseUnreadReceipt, { signal })
    },
    markNotificationRead(id: string, signal?: AbortSignal) {
      return http.json(`/api/v1/notifications/${segment(id)}/read`, parseUnreadReceipt, {
        method: 'POST',
        signal,
      })
    },
    markAllNotificationsRead(box?: NotificationBox, signal?: AbortSignal) {
      return http.json('/api/v1/notifications/read-all', parseUnreadReceipt, {
        method: 'POST',
        query: box ? { box } : undefined,
        signal,
      })
    },
    getNotificationPreferences(signal?: AbortSignal) {
      return http.json('/api/v1/notifications/preferences', parsePreferences, { signal })
    },
    setNotificationPreferences(prefs: Partial<NotificationPreferences>, signal?: AbortSignal) {
      return http.json('/api/v1/notifications/preferences', parsePreferences, {
        method: 'PUT',
        body: prefs,
        signal,
      })
    },
    getUnreadNotifications: () => unreadNotifications,
    setUnreadNotifications: (count: number) => {
      unreadNotifications = Math.max(0, Math.floor(count))
    },
  }

  return runtime
}

let activeRuntime: Runtime | undefined

export function bootstrapRuntime(options?: CreateRuntimeOptions): Runtime {
  activeRuntime = createRuntime(options)
  return activeRuntime
}

export function getRuntime(): Runtime {
  activeRuntime ??= createRuntime()
  return activeRuntime
}
