import { AcademicClient } from '@stuhelper/sdk/academic'
import { CapabilitiesStore, PlatformApi } from '@stuhelper/sdk/capabilities'
import { FavoritesClient } from '@stuhelper/sdk/favorites'
import { LegalClient } from '@stuhelper/sdk/legal'
import { NotificationsClient } from '@stuhelper/sdk/notifications'
import { ResourcesClient } from '@stuhelper/sdk/resources'
import { SessionApi, SessionMachine } from '@stuhelper/sdk/session'
import { HttpClient, type Transport } from '@stuhelper/sdk/transport'
import { createWechatTransport, type WechatRequestFn, type WechatTokenStore } from '@stuhelper/sdk/transport/wechat'
import { VerificationClient } from '@stuhelper/sdk/verification'
import { CommunityStore } from './community'
import { createDemoTransport } from './demo'
import {
  createWxStorage,
  DEMO_MODE_KEY,
  PENDING_BIND_KEY,
  PLACEHOLDER_API_BASE,
  resolveApiBase,
  TOKEN_KEY,
  type KeyValueStore,
} from './storage'

export interface Runtime {
  readonly baseUrl: string
  readonly isDemo: boolean
  readonly storage: KeyValueStore
  readonly tokens: Required<WechatTokenStore>
  readonly http: HttpClient
  readonly capabilities: CapabilitiesStore
  readonly session: SessionMachine
  readonly academic: AcademicClient
  readonly favorites: FavoritesClient
  readonly legal: LegalClient
  readonly notifications: NotificationsClient
  readonly resources: ResourcesClient
  readonly verification: VerificationClient
  readonly community: CommunityStore
}

export interface CreateRuntimeOptions {
  baseUrl?: string
  demo?: boolean
  storage?: KeyValueStore
  request?: WechatRequestFn
  transport?: Transport
}

export function createRuntime(options: CreateRuntimeOptions = {}): Runtime {
  const storage = options.storage ?? createWxStorage()
  const baseUrl = (options.baseUrl ?? resolveApiBase(storage)).replace(/\/+$/, '')
  const savedDemo = storage.get(DEMO_MODE_KEY)
  // Explicit transport/request (tests) always uses real transport; otherwise default to demo
  // mode until a real API base URL is configured.
  const isDemo = options.transport || options.request
    ? false
    : (options.demo ?? (savedDemo === '1' || (savedDemo !== '0' && baseUrl === PLACEHOLDER_API_BASE)))

  const tokens: Required<WechatTokenStore> = {
    getToken: () => storage.get(TOKEN_KEY),
    setToken: (token: string) => storage.set(TOKEN_KEY, token),
    clearToken: () => storage.remove(TOKEN_KEY),
  }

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

  const transport = options.transport ?? (isDemo
    ? createDemoTransport()
    : createWechatTransport({
        baseUrl,
        tokenStore: tokens,
        request: requestFn,
      }))

  const ref: { session?: SessionMachine } = {}
  const http = new HttpClient(transport, {
    onUnavailable: () => ref.session?.revalidate(true),
    onDenied: (status) => {
      if (status === 401) {
        tokens.clearToken()
        ref.session?.invalidate()
      } else {
        ref.session?.revalidate(false)
      }
    },
  })

  const sessionApi = new SessionApi(http)
  const sessionMachine = new SessionMachine(sessionApi, {
    onClearAccountData: () => {
      storage.remove(PENDING_BIND_KEY)
    },
  })
  ref.session = sessionMachine

  return {
    baseUrl,
    isDemo,
    storage,
    tokens,
    http,
    capabilities: new CapabilitiesStore(new PlatformApi(http)),
    session: sessionMachine,
    academic: new AcademicClient(http),
    favorites: new FavoritesClient(http),
    legal: new LegalClient(http),
    notifications: new NotificationsClient(http),
    resources: new ResourcesClient(http),
    verification: new VerificationClient(http),
    community: new CommunityStore(),
  }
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
