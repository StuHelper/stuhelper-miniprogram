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
import { createCatalogDomain } from '@stuhelper/sdk/domains/catalog'
import { createSdkClient, type SdkClient } from '@stuhelper/sdk/domains/client'
import {
  fetchNotificationPreferences,
  fetchNotificationsUnreadSummary,
  postNotificationRead,
  postNotificationsReadAll,
  putNotificationPreferences,
} from '@stuhelper/sdk/domains/notifications'
import { createProfilesDomain } from '@stuhelper/sdk/domains/profiles'
import { createReviewsDomain } from '@stuhelper/sdk/domains/reviews'
import { ApiError } from '@stuhelper/sdk/errors'
import { FavoritesClient } from '@stuhelper/sdk/favorites'
import type { ChallengeHandler, GuardChallengeCoordinator } from '@stuhelper/sdk/guard'
import { LegalClient } from '@stuhelper/sdk/legal'
import { NotificationsClient, type NotificationBox } from '@stuhelper/sdk/notifications'
import {
  clearScopeQueries,
  createScopedQueryClient,
  normalizeScope,
  queryKeys,
  resetAccountCache,
  staleTimes,
  type QueryScope,
} from '@stuhelper/sdk/query-keys'
import { ResourcesClient } from '@stuhelper/sdk/resources'
import { SessionApi, SessionMachine } from '@stuhelper/sdk/session'
import {
  EtagMemoryCache,
  HttpClient,
  unwrapValidated,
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

interface UnreadCountReceipt {
  count: number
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
  getUnreadNotifications(): number | null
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
  const count = 'count' in value ? value.count : undefined
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new ApiError('incompatible')
  return { count }
}

function buildBatchers(
  sdk: SdkClient,
  epoch: number,
  getEpoch: () => number,
  scopeSignal: AbortSignal,
  windowMs?: number,
): RuntimeBatchers {
  const opts = windowMs !== undefined ? { windowMs } : undefined
  const scopedTransport: Transport = Object.assign(
    async (req: Parameters<Transport>[0]) => {
      if (epoch !== getEpoch() || scopeSignal.aborted || req.signal?.aborted) {
        throw new ApiError('cancelled')
      }
      const { signal: combined, cleanup } = combineSignals(req.signal ? [scopeSignal, req.signal] : [scopeSignal])
      try {
        const res = await sdk.transport({ ...req, signal: combined })
        if (epoch !== getEpoch() || scopeSignal.aborted) {
          throw new ApiError('cancelled')
        }
        return res
      } finally {
        cleanup()
      }
    },
    sdk.transport.getScopeKey ? { getScopeKey: sdk.transport.getScopeKey } : {},
  )
  const scopedOptions = { ...sdk.http.apiClientOptions(), transport: scopedTransport }
  const catalogDomain = createCatalogDomain(scopedOptions)
  const reviewsDomain = createReviewsDomain(scopedOptions)
  const profilesDomain = createProfilesDomain(scopedOptions)
  const catalogInner = catalogDomain.createObjectBatcher({ windowMs: 0 })
  const courseReviewInner = reviewsDomain.createSummaryBatcher('course', { windowMs: 0 })
  const teacherReviewInner = reviewsDomain.createSummaryBatcher('teacher', { windowMs: 0 })
  const profileInner = profilesDomain.createProfileBatcher({ windowMs: 0 })

  return {
    catalogObjects: createCatalogObjectBatcher(async (ids) => {
      const items = (await Promise.all(ids.map((id) => catalogInner.fetch(id)))).filter(
        (item): item is CatalogBatchObject => item !== null,
      )
      return { items }
    }, opts),
    courseReviewSummaries: createReviewSummaryBatcher(async (ids) => {
      const items = (await Promise.all(ids.map((id) => courseReviewInner.fetch(id)))).filter(
        (item): item is ReviewBatchSummary => item !== null,
      )
      return { items }
    }, opts),
    teacherReviewSummaries: createReviewSummaryBatcher(async (ids) => {
      const items = (await Promise.all(ids.map((id) => teacherReviewInner.fetch(id)))).filter(
        (item): item is ReviewBatchSummary => item !== null,
      )
      return { items }
    }, opts),
    publicProfiles: createPublicProfileBatcher(async (ids) => {
      const items = (await Promise.all(ids.map((id) => profileInner.fetch(id)))).filter(
        (item): item is PublicProfileBatchSummary => item !== null,
      )
      return { items }
    }, opts),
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

  // A read receipt is the latest count for the exact account and school that made the change.
  async function recordRead(write: Promise<UnreadCountReceipt>) {
    const context = scope()
    const { signal } = scopeController
    const receipt = await write
    if (signal.aborted) throw new ApiError('cancelled')
    await queryClient.cancelQueries({ queryKey: queryKeys.notifications.all(context) })
    if (signal.aborted) throw new ApiError('cancelled')
    queryClient.setQueryData(queryKeys.notifications.unread(context), receipt)
    await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.list(context) })
    return receipt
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
    getUnreadNotifications() {
      return queryClient.getQueryData<UnreadCountReceipt>(queryKeys.notifications.unread(scope()))?.count ?? null
    },
    getUnreadSummary(signal?: AbortSignal) {
      return runtime.fetchScoped(
        queryKeys.notifications.unread(scope()),
        async request => unwrapValidated(await fetchNotificationsUnreadSummary(sdk.notifications, request), parseUnreadReceipt),
        staleTimes.realtime,
        signal,
      )
    },
    markNotificationRead(id: string, signal?: AbortSignal) {
      return recordRead(postNotificationRead(sdk.notifications, id, signal)
        .then(result => unwrapValidated(result, parseUnreadReceipt, { write: true })))
    },
    markAllNotificationsRead(box?: NotificationBox, signal?: AbortSignal) {
      return recordRead(postNotificationsReadAll(sdk.notifications, box, signal)
        .then(result => unwrapValidated(result, parseUnreadReceipt, { write: true })))
    },
    async getNotificationPreferences(signal?: AbortSignal) {
      return unwrapValidated(await fetchNotificationPreferences(sdk.notifications, signal), parsePreferences)
    },
    async setNotificationPreferences(prefs: Partial<NotificationPreferences>, signal?: AbortSignal) {
      return unwrapValidated(await putNotificationPreferences(sdk.notifications, prefs, signal), parsePreferences, { write: true })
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
