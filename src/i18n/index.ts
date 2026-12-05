import zhCN from './locales/zh-CN.json'
import enUS from './locales/en-US.json'
import frFR from './locales/fr-FR.json'
import ruRU from './locales/ru-RU.json'
import jaJP from './locales/ja-JP.json'
import koKR from './locales/ko-KR.json'
import esES from './locales/es-ES.json'
import arEG from './locales/ar-EG.json'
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

const dictionaries: Record<Locale, Messages> = {
  'zh-CN': zhCN,
  'en-US': enUS,
  'fr-FR': frFR,
  'ru-RU': ruRU,
  'ja-JP': jaJP,
  'ko-KR': koKR,
  'es-ES': esES,
  'ar-EG': arEG,
}

let currentLocale: Locale = 'zh-CN'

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
  currentLocale = locale
  storage.set(LOCALE_KEY, locale)
  return currentLocale
}

export function getMessages(locale: Locale = currentLocale): Messages {
  return dictionaries[locale]
}

export function pageLocaleData(storage?: KeyValueStore) {
  const locale = getLocale(storage)
  return {
    locale,
    rtl: isRtlLocale(locale),
    t: getMessages(locale),
  }
}
