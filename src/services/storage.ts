declare const __STUHELPER_API_BASE__: string

export const TOKEN_KEY = 'stuhelper.bearer_token'
export const PENDING_BIND_KEY = 'stuhelper.pending_bind_token'
export const LOCALE_KEY = 'stuhelper.locale'
export const API_BASE_OVERRIDE_KEY = 'stuhelper.api_base'
export const DEMO_MODE_KEY = 'stuhelper.demo_mode'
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

export function resolveApiBase(store: KeyValueStore): string {
  const override = store.get(API_BASE_OVERRIDE_KEY)
  if (override && /^https?:\/\/[^/\s]+$/.test(override)) return override
  return typeof __STUHELPER_API_BASE__ === 'string' && __STUHELPER_API_BASE__
    ? __STUHELPER_API_BASE__
    : 'https://stuhelper.example.edu.cn'
}
