import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, context } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const distDir = path.join(root, 'dist')
const vendorDir = path.join(distDir, 'vendor', 'sdk')
const watchMode = process.argv.includes('--watch')

const sdkSubpaths = [
  'errors',
  'schema',
  'mutation',
  'text-encoding',
  'transport',
  'transport/wechat',
  'capabilities',
  'session',
  'academic',
  'favorites',
  'legal',
  'notifications',
  'resources',
  'verification',
]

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
    // Locale JSON files are inlined into JS by esbuild because WeChat require() only loads .js modules.
    if (file.includes(`${path.sep}i18n${path.sep}locales${path.sep}`)) continue
    const rel = path.relative(srcDir, file)
    const target = path.join(distDir, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(file, target)
  }
}

async function bundleSdkVendors() {
  fs.mkdirSync(vendorDir, { recursive: true })
  const entryPoints = {}
  for (const sub of sdkSubpaths) {
    entryPoints[sub] = `@stuhelper/sdk/${sub}`
  }
  await build({
    entryPoints,
    outdir: vendorDir,
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2020',
    minify: true,
    sourcemap: false,
    logLevel: 'warning',
  })
}

function rewriteSdkImportsPlugin() {
  return {
    name: 'rewrite-sdk-imports',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@stuhelper\/sdk(?:\/.+)?$/ }, (args) => {
        const sub = args.path === '@stuhelper/sdk' ? 'index' : args.path.slice('@stuhelper/sdk/'.length)
        const importerRel = path.relative(srcDir, args.importer)
        const importerDistDir = path.dirname(path.join(distDir, importerRel))
        const targetVendorFile = path.join(vendorDir, `${sub}.js`)
        let rel = path.relative(importerDistDir, targetVendorFile).split(path.sep).join('/')
        if (!rel.startsWith('.')) rel = `./${rel}`
        return { path: rel, external: true }
      })
      pluginBuild.onResolve({ filter: /^\./ }, (args) => {
        if (args.kind !== 'import-statement' && args.kind !== 'require-call') return null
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
    target: 'es2020',
    sourcemap: false,
    define: {
      __STUHELPER_API_BASE__: JSON.stringify(process.env.STUHELPER_API_BASE || 'https://stuhelper.example.edu.cn'),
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

fs.rmSync(distDir, { recursive: true, force: true })
fs.mkdirSync(distDir, { recursive: true })
await bundleSdkVendors()
copyStaticFiles()
await compileSources()
if (!watchMode) {
  console.log('Built miniprogram into dist/')
}
