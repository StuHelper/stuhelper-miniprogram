import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const localesDir = path.join(root, 'src', 'i18n', 'locales')
const requiredLocales = ['zh-CN', 'en-US', 'fr-FR', 'ru-RU', 'ja-JP', 'ko-KR', 'es-ES', 'ar-EG']

function flattenKeys(obj, prefix = '') {
  const keys = []
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, next))
    } else if (typeof v === 'string' && v.trim().length > 0) {
      keys.push(next)
    } else {
      throw new Error(`Empty or invalid translation value at ${next}`)
    }
  }
  return keys.sort()
}

const basePath = path.join(localesDir, 'zh-CN.json')
const baseKeys = flattenKeys(JSON.parse(fs.readFileSync(basePath, 'utf8')))

for (const locale of requiredLocales) {
  const filePath = path.join(localesDir, `${locale}.json`)
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing locale file: ${locale}.json`)
  }
  const keys = flattenKeys(JSON.parse(fs.readFileSync(filePath, 'utf8')))
  const missing = baseKeys.filter((k) => !keys.includes(k))
  const extra = keys.filter((k) => !baseKeys.includes(k))
  if (missing.length || extra.length) {
    throw new Error(`Locale ${locale} mismatch: missing=[${missing.join(', ')}], extra=[${extra.join(', ')}]`)
  }
}

console.log(`PASS: all 8 locales match (${baseKeys.length} keys each)`)
