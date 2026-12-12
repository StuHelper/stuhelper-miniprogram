import zhCN from './locales/zh-CN.json'
import { createWxStorage, LOCALE_KEY, type KeyValueStore } from '../services/storage'

export const supportedLocales = [
  'zh-CN',
  'en-US',
  'fr-FR',
  'ru-RU',
  'ja-JP',
  'ko-KR',
  'es-ES',
  'ar-EG',
] as const

export type Locale = (typeof supportedLocales)[number]

export const localeLabels: Record<Locale, string> = {
  'zh-CN': '简体中文',
  'en-US': 'English',
  'fr-FR': 'Français',
  'ru-RU': 'Русский',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
  'es-ES': 'Español',
  'ar-EG': 'العربية',
}

export type Messages = typeof zhCN

/**
 * Only `zh-CN` is statically bundled into the WeChat main package to keep main-package
 * footprint lean. The 7 non-Chinese dictionaries live in the `packages/account` subpackage
 * (`dist/packages/account/i18n/<locale>.js`) and are loaded on demand via `loadLocale()`.
 */
const dictionaries: Partial<Record<Locale, Messages>> = {
  'zh-CN': zhCN,
}

let currentLocale: Locale = 'zh-CN'
const localeListeners = new Set<(locale: Locale) => void>()

export function onLocaleReady(listener: (locale: Locale) => void): () => void {
  localeListeners.add(listener)
  return () => localeListeners.delete(listener)
}

function notifyLocaleReady(locale: Locale) {
  if (locale !== currentLocale) return
  for (const listener of [...localeListeners]) {
    try {
      listener(locale)
    } catch {
      // Keep notifying other mounted pages/components.
    }
  }
}

type AsyncRequire = ((id: string) => unknown) & {
  async?: (id: string) => Promise<unknown>
}

function getRuntimeRequire(): AsyncRequire | undefined {
  return typeof require === 'function' ? (require as unknown as AsyncRequire) : undefined
}

function resolveLocaleSync(locale: Locale): Messages | undefined {
  const cached = dictionaries[locale]
  if (cached) return cached
  const req = getRuntimeRequire()
  if (!req) return undefined
  // Try compiled subpackage path first (dist/i18n -> dist/packages/account/i18n/<locale>.js),
  // then source JSON path (src/i18n -> src/i18n/locales/<locale>.json) for Vitest/Node.
  for (const candidate of [`../packages/account/i18n/${locale}.js`, `./locales/${locale}.json`]) {
    try {
      const mod = req(candidate) as Messages | { default?: Messages }
      const dict = (mod && typeof mod === 'object' && 'default' in mod && mod.default ? mod.default : mod) as Messages
      if (dict && typeof dict === 'object' && 'app' in dict) {
        dictionaries[locale] = dict
        return dict
      }
    } catch {
      // Try next candidate or fall back to async loading.
    }
  }
  return undefined
}

export async function loadLocale(locale: Locale): Promise<Messages> {
  if (dictionaries[locale]) return dictionaries[locale]
  const req = getRuntimeRequire()
  if (req && typeof req.async === 'function') {
    try {
      const mod = (await req.async(`../packages/account/i18n/${locale}.js`)) as Messages | { default?: Messages }
      const dict = (mod && typeof mod === 'object' && 'default' in mod && mod.default ? mod.default : mod) as Messages
      if (dict && typeof dict === 'object' && 'app' in dict) {
        dictionaries[locale] = dict
        notifyLocaleReady(locale)
        return dict
      }
    } catch {
      // Fall back to sync/ESM loader below.
    }
  }
  const syncLoaded = resolveLocaleSync(locale)
  if (syncLoaded) {
    notifyLocaleReady(locale)
    return syncLoaded
  }
  return zhCN
}

export function isSupportedLocale(value: string | null | undefined): value is Locale {
  return typeof value === 'string' && (supportedLocales as readonly string[]).includes(value)
}

export function isRtlLocale(locale: Locale): boolean {
  return locale === 'ar-EG'
}

export function getLocale(storage: KeyValueStore = createWxStorage()): Locale {
  const saved = storage.get(LOCALE_KEY)
  if (isSupportedLocale(saved)) currentLocale = saved
  return currentLocale
}

export function setLocale(locale: Locale, storage: KeyValueStore = createWxStorage()): Locale {
  const changed = currentLocale !== locale
  currentLocale = locale
  storage.set(LOCALE_KEY, locale)
  if (!dictionaries[locale]) {
    void loadLocale(locale)
  } else if (changed) {
    notifyLocaleReady(locale)
  }
  return currentLocale
}

export function getMessages(locale: Locale = currentLocale): Messages {
  return dictionaries[locale] ?? resolveLocaleSync(locale) ?? zhCN
}

export function pageLocaleData(storage?: KeyValueStore) {
  const locale = getLocale(storage)
  return {
    locale,
    rtl: isRtlLocale(locale),
    t: getMessages(locale),
  }
}
