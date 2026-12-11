import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, context } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const distDir = path.join(root, 'dist')
const vendorDir = path.join(distDir, 'vendor', 'sdk')
const watchMode = process.argv.includes('--watch')

/**
 * Host-supported `@stuhelper/sdk` subpaths for WeChat Mini Program.
 * Bundled together into ONE shared runtime graph (`vendor/sdk/runtime.js`) so
 * `ApiError`, `HttpClient`, `GuardChallengeCoordinator`, `Mutation`, and
 * `QueryClient` share a single runtime class identity (`instanceof` works across
 * every subpath) with zero duplicated third-party code.
 */
export const supportedSdkSubpaths = [
  'errors',
  'validators',
  'guard',
  'mutation',
  'batch',
  'query-keys',
  'text-encoding',
  'transport',
  'transport/wechat',
  'domains/catalog',
  'domains/client',
  'domains/community',
  'domains/guard',
  'domains/notifications',
  'domains/profiles',
  'domains/reviews',
  'domains/session',
  'capabilities',
  'session',
  'academic',
  'community',
  'favorites',
  'legal',
  'notifications',
  'resources',
  'verification',
]

const supportedSet = new Set(supportedSdkSubpaths)

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, list)
    else list.push(full)
  }
  return list
}

function copyStaticFiles() {
  for (const file of walk(srcDir)) {
    if (file.endsWith('.ts')) continue
    // Locale JSON files are emitted separately: zh-CN into main i18n bundle, non-Chinese into subpackage.
    if (file.includes(`${path.sep}i18n${path.sep}locales${path.sep}`)) continue
    const rel = path.relative(srcDir, file)
    const target = path.join(distDir, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(file, target)
  }
}

function emitSubpackageLocales() {
  const localesDir = path.join(srcDir, 'i18n', 'locales')
  const outDir = path.join(distDir, 'packages', 'account', 'i18n')
  fs.mkdirSync(outDir, { recursive: true })
  for (const entry of fs.readdirSync(localesDir)) {
    if (!entry.endsWith('.json') || entry === 'zh-CN.json') continue
    const locale = entry.slice(0, -'.json'.length)
    const parsed = JSON.parse(fs.readFileSync(path.join(localesDir, entry), 'utf8'))
    fs.writeFileSync(
      path.join(outDir, `${locale}.js`),
      `module.exports = ${JSON.stringify(parsed)};\n`,
      'utf8',
    )
  }
}

async function bundleSdkVendors() {
  fs.mkdirSync(vendorDir, { recursive: true })

  const lines = supportedSdkSubpaths.map(
    (sub, idx) => `import * as m_${idx} from '@stuhelper/sdk/${sub}';`,
  )
  const exportEntries = supportedSdkSubpaths
    .map((sub, idx) => `  ${JSON.stringify(sub)}: m_${idx},`)
    .join('\n')
  const virtualSource = `${lines.join('\n')}\nexport default {\n${exportEntries}\n};\n`

  await build({
    stdin: {
      contents: virtualSource,
      resolveDir: root,
      sourcefile: 'sdk-runtime-entry.ts',
      loader: 'ts',
    },
    outfile: path.join(vendorDir, 'runtime.js'),
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2017',
    minify: true,
    sourcemap: false,
    logLevel: 'warning',
  })

  for (const sub of supportedSdkSubpaths) {
    const shimPath = path.join(vendorDir, `${sub}.js`)
    fs.mkdirSync(path.dirname(shimPath), { recursive: true })
    let relRuntime = path.relative(path.dirname(shimPath), path.join(vendorDir, 'runtime.js')).split(path.sep).join('/')
    if (!relRuntime.startsWith('.')) relRuntime = `./${relRuntime}`
    fs.writeFileSync(
      shimPath,
      `module.exports = require(${JSON.stringify(relRuntime)}).default[${JSON.stringify(sub)}];\n`,
      'utf8',
    )
  }
}

function rewriteSdkImportsPlugin() {
  return {
    name: 'rewrite-sdk-imports',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@stuhelper\/sdk(?:\/.+)?$/ }, (args) => {
        if (args.path === '@stuhelper/sdk') {
          return {
            errors: [{
              text: `Unsupported bare "@stuhelper/sdk" import in ${path.relative(root, args.importer)}; import a WeChat-supported subpath explicitly.`,
            }],
          }
        }
        const sub = args.path.slice('@stuhelper/sdk/'.length)
        if (!supportedSet.has(sub)) {
          return {
            errors: [{
              text: `Unsupported "@stuhelper/sdk/${sub}" subpath in ${path.relative(root, args.importer)}; allowed subpaths: ${supportedSdkSubpaths.join(', ')}.`,
            }],
          }
        }
        const importerRel = path.relative(srcDir, args.importer)
        const importerDistDir = path.dirname(path.join(distDir, importerRel))
        const targetVendorFile = path.join(vendorDir, `${sub}.js`)
        let rel = path.relative(importerDistDir, targetVendorFile).split(path.sep).join('/')
        if (!rel.startsWith('.')) rel = `./${rel}`
        return { path: rel, external: true }
      })
      pluginBuild.onResolve({ filter: /^qrcode$/ }, (args) =>
        pluginBuild.resolve('qrcode/lib/core/qrcode.js', {
          importer: args.importer,
          resolveDir: args.resolveDir,
          kind: args.kind,
        }),
      )
      pluginBuild.onResolve({ filter: /^\./ }, (args) => {
        if (args.kind !== 'import-statement' && args.kind !== 'require-call') return null
        if (!args.importer.startsWith(`${srcDir}${path.sep}`)) return null
        if (args.path.endsWith('.json')) return null
        const normalized = args.path.replace(/\.ts$/, '')
        return { path: normalized, external: true }
      })
    },
  }
}

async function compileSources() {
  const tsFiles = walk(srcDir).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  const buildOptions = {
    entryPoints: tsFiles,
    outbase: srcDir,
    outdir: distDir,
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    mainFields: ['browser', 'module', 'main'],
    target: 'es2017',
    sourcemap: false,
    define: {
      __STUHELPER_API_BASE__: JSON.stringify(process.env.STUHELPER_API_BASE || 'https://stuhelper.example.edu.cn'),
      __STUHELPER_CAPTCHA_URL__: JSON.stringify(process.env.STUHELPER_CAPTCHA_URL || ''),
    },
    plugins: [rewriteSdkImportsPlugin()],
    logLevel: 'warning',
  }
  if (watchMode) {
    const ctx = await context(buildOptions)
    await ctx.watch()
    console.log('Watching src/ -> dist/ ...')
  } else {
    await build(buildOptions)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.rmSync(distDir, { recursive: true, force: true })
  fs.mkdirSync(distDir, { recursive: true })
  copyStaticFiles()
  emitSubpackageLocales()
  await bundleSdkVendors()
  await compileSources()
  console.log('Built miniprogram into dist/')
}
