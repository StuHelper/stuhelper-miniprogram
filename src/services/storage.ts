declare const __STUHELPER_API_BASE__: string
declare const __STUHELPER_CAPTCHA_URL__: string

export const TOKEN_KEY = 'stuhelper.bearer_token'
export const PENDING_BIND_KEY = 'stuhelper.pending_bind_token'
export const LOCALE_KEY = 'stuhelper.locale'
export const SCHOOL_ID_KEY = 'stuhelper.school_id'
export const API_BASE_OVERRIDE_KEY = 'stuhelper.api_base'
export const CAPTCHA_URL_OVERRIDE_KEY = 'stuhelper.captcha_url'
export const SEARCH_HISTORY_KEY = 'stuhelper.search_history'
export const SEARCH_HISTORY_ENABLED_KEY = 'stuhelper.search_history_enabled'
export const PLACEHOLDER_API_BASE = 'https://stuhelper.example.edu.cn'

export interface KeyValueStore {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): void
}

export function createWxStorage(): KeyValueStore {
  return {
    get(key: string): string | null {
      try {
        const value = wx.getStorageSync(key)
        return typeof value === 'string' && value.length > 0 ? value : null
      } catch {
        return null
      }
    },
    set(key: string, value: string): void {
      try {
        wx.setStorageSync(key, value)
      } catch {
        // Ignore storage quota/availability errors; server remains authoritative.
      }
    },
    remove(key: string): void {
      try {
        wx.removeStorageSync(key)
      } catch {
        // Ignore removal errors.
      }
    },
  }
}

export function createMemoryStorage(): KeyValueStore {
  const map = new Map<string, string>()
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => { map.set(key, value) },
    remove: (key) => { map.delete(key) },
  }
}

export const STRICT_HTTPS_ORIGIN_RE = /^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/

export function safeDecodeURIComponent(value: string | undefined): string {
  if (!value) return ''
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

export function isValidHttpsOrigin(raw: string): boolean {
  if (!STRICT_HTTPS_ORIGIN_RE.test(raw)) return false
  const hostPort = raw.slice('https://'.length)
  const colon = hostPort.lastIndexOf(':')
  const host = colon >= 0 ? hostPort.slice(0, colon) : hostPort
  if (!host || host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false
  if (colon >= 0) {
    const port = Number(hostPort.slice(colon + 1))
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false
  }
  return true
}

export function isValidHttpsUrl(raw: string): boolean {
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[^\s#]*)?$/.test(raw)) return false
  const slash = raw.indexOf('/', 'https://'.length)
  const origin = slash >= 0 ? raw.slice(0, slash) : raw
  return isValidHttpsOrigin(origin)
}

export function resolveApiBase(store: KeyValueStore): string {
  const override = store.get(API_BASE_OVERRIDE_KEY)
  if (override && isValidHttpsOrigin(override)) return override
  return typeof __STUHELPER_API_BASE__ === 'string' && __STUHELPER_API_BASE__
    ? __STUHELPER_API_BASE__
    : PLACEHOLDER_API_BASE
}

export function resolveCaptchaUrl(store: KeyValueStore): string {
  const override = store.get(CAPTCHA_URL_OVERRIDE_KEY)
  if (override && isValidHttpsUrl(override)) return override
  return typeof __STUHELPER_CAPTCHA_URL__ === 'string' && isValidHttpsUrl(__STUHELPER_CAPTCHA_URL__)
    ? __STUHELPER_CAPTCHA_URL__
    : ''
}
