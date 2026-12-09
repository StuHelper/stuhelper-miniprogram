import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const localesDir = path.join(srcDir, 'i18n', 'locales')
const requiredLocales = ['zh-CN', 'en-US', 'fr-FR', 'ru-RU', 'ja-JP', 'ko-KR', 'es-ES', 'ar-EG']
const cjkPattern = /\p{Script=Han}/u
const placeholderPattern = /\{([a-zA-Z0-9_]+)\}/g

function flattenEntries(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenEntries(v, next, out)
    } else if (typeof v === 'string' && v.trim().length > 0) {
      out.set(next, v)
    } else {
      throw new Error(`Empty or invalid translation value at ${next}`)
    }
  }
  return out
}

function extractPlaceholderSignature(text) {
  const counts = new Map()
  for (const match of text.matchAll(placeholderPattern)) {
    const name = match[1]
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => `${name}:${count}`)
    .join(',')
}

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, list)
    else list.push(full)
  }
  return list
}

function isInsideLocaleLabels(node) {
  let current = node.parent
  while (current) {
    if (
      ts.isVariableDeclaration(current) &&
      ts.isIdentifier(current.name) &&
      current.name.text === 'localeLabels'
    ) {
      return true
    }
    current = current.parent
  }
  return false
}

function scanTypeScriptFile(filePath, allowLocaleLabels, violations) {
  const content = fs.readFileSync(filePath, 'utf8')
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)
  const rel = path.relative(root, filePath)

  const checkLiteral = (node, text) => {
    if (!cjkPattern.test(text)) return
    if (allowLocaleLabels && isInsideLocaleLabels(node)) return
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    violations.push(`${rel}:${line + 1}: ${JSON.stringify(text)}`)
  }

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      checkLiteral(node, node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

function scanWxmlFile(filePath, violations) {
  const content = fs.readFileSync(filePath, 'utf8')
  const cleaned = content.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
  const rel = path.relative(root, filePath)
  const lines = cleaned.split('\n')
  lines.forEach((line, idx) => {
    if (cjkPattern.test(line)) {
      violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
    }
  })
}

function scanJsonValue(value, keyPath, rel, violations) {
  if (typeof value === 'string') {
    if (cjkPattern.test(value)) {
      violations.push(`${rel} (${keyPath}): ${JSON.stringify(value)}`)
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => scanJsonValue(item, `${keyPath}[${idx}]`, rel, violations))
    return
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      scanJsonValue(v, keyPath ? `${keyPath}.${k}` : k, rel, violations)
    }
  }
}

const basePath = path.join(localesDir, 'zh-CN.json')
const baseMap = flattenEntries(JSON.parse(fs.readFileSync(basePath, 'utf8')))
const baseKeys = [...baseMap.keys()].sort()

for (const locale of requiredLocales) {
  const filePath = path.join(localesDir, `${locale}.json`)
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing locale file: ${locale}.json`)
  }
  const map = flattenEntries(JSON.parse(fs.readFileSync(filePath, 'utf8')))
  const keys = [...map.keys()].sort()
  const missing = baseKeys.filter((k) => !map.has(k))
  const extra = keys.filter((k) => !baseMap.has(k))
  if (missing.length || extra.length) {
    throw new Error(`Locale ${locale} mismatch: missing=[${missing.join(', ')}], extra=[${extra.join(', ')}]`)
  }
  for (const key of baseKeys) {
    const expectedPh = extractPlaceholderSignature(baseMap.get(key))
    const actualPh = extractPlaceholderSignature(map.get(key))
    if (expectedPh !== actualPh) {
      throw new Error(`Locale ${locale} placeholder mismatch at ${key}: expected {${expectedPh}}, got {${actualPh}}`)
    }
  }
}

const localesPrefix = `${localesDir}${path.sep}`
const i18nIndexPath = path.join(srcDir, 'i18n', 'index.ts')
const violations = []

for (const file of walk(srcDir)) {
  if (file.startsWith(localesPrefix)) continue
  const ext = path.extname(file)
  if (ext === '.ts') {
    scanTypeScriptFile(file, file === i18nIndexPath, violations)
  } else if (ext === '.wxml') {
    scanWxmlFile(file, violations)
  } else if (ext === '.json') {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    scanJsonValue(parsed, '', path.relative(root, file), violations)
  }
}

if (violations.length > 0) {
  console.error(`FAIL: hardcoded CJK text found outside src/i18n/locales/:\n${violations.join('\n')}`)
  process.exit(1)
}

console.log(`PASS: all 8 locales match (${baseKeys.length} keys each, exact placeholder counts verified) and 0 hardcoded CJK strings in .ts/.wxml/.json`)
