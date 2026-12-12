import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { beforeAll, describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')
const sha256V1 = 'a'.repeat(64)
const sha256V2 = 'b'.repeat(64)

interface MiniPageInstance {
  data: Record<string, unknown>
  setData(patch: Record<string, unknown>, cb?: () => void): void
  selectComponent?: (selector: string) => unknown
  [key: string]: unknown
}

function createMiniProgramHost(
  baseDir: string,
  wxStub: Record<string, unknown>,
  options: {
    asyncOnlySubpackage?: boolean
    isolatedNoBrowserGlobals?: boolean
    selectComponent?: (selector: string, page: MiniPageInstance) => unknown
  } = {},
) {
  const cache = new Map<string, { exports: unknown }>()
  const registeredPages = new Map<string, Record<string, unknown>>()
  const isolatedContext = options.isolatedNoBrowserGlobals
    ? (() => {
        const sandbox: Record<string, unknown> = {
          console,
          setTimeout,
          clearTimeout,
          queueMicrotask,
          AbortController,
          AbortSignal,
        }
        sandbox.globalThis = sandbox
        return vm.createContext(sandbox)
      })()
    : undefined

  const resolveFile = (fromDir: string, request: string): string => {
    const candidate = path.resolve(fromDir, request)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
    if (fs.existsSync(`${candidate}.js`)) return `${candidate}.js`
    if (fs.existsSync(`${candidate}.json`)) return `${candidate}.json`
    if (fs.existsSync(path.join(candidate, 'index.js'))) return path.join(candidate, 'index.js')
    throw new Error(`Cannot resolve CJS module "${request}" from ${fromDir}`)
  }

  let currentRel = ''

  const sandboxGlobals: Record<string, unknown> = {
    wx: wxStub,
    Page: (def: Record<string, unknown>) => {
      registeredPages.set(currentRel, def)
    },
    Component: () => {},
    App: () => {},
  }

  const load = (absPath: string): unknown => {
    const existing = cache.get(absPath)
    if (existing) return existing.exports
    if (absPath.endsWith('.json')) {
      const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8')) as unknown
      cache.set(absPath, { exports: parsed })
      return parsed
    }
    const mod: { exports: unknown } = { exports: {} }
    cache.set(absPath, mod)
    const dir = path.dirname(absPath)
    const localRequire = Object.assign(
      (spec: string) => {
        const target = resolveFile(dir, spec)
        if (options.asyncOnlySubpackage && target.includes(`${path.sep}packages${path.sep}account${path.sep}i18n${path.sep}`)) {
          throw new Error('Subpackage JS must be loaded via require.async')
        }
        return load(target)
      },
      {
        async: async (spec: string) => {
          await Promise.resolve()
          return load(resolveFile(dir, spec))
        },
      },
    )
    const prevRel = currentRel
    currentRel = path.relative(baseDir, absPath).split(path.sep).join('/')
    const code = fs.readFileSync(absPath, 'utf8')
    const wrapper = `(function(exports, require, module, __filename, __dirname, wx, Page, Component, App) {\n${code}\n})`
    const fn = (
      isolatedContext
        ? vm.runInContext(wrapper, isolatedContext, { filename: absPath })
        : vm.runInThisContext(wrapper, { filename: absPath })
    ) as (
      e: unknown,
      r: unknown,
      m: { exports: unknown },
      f: string,
      d: string,
      w: unknown,
      p: unknown,
      c: unknown,
      a: unknown,
    ) => void
    fn(mod.exports, localRequire, mod, absPath, dir, sandboxGlobals.wx, sandboxGlobals.Page, sandboxGlobals.Component, sandboxGlobals.App)
    currentRel = prevRel
    return mod.exports
  }

  const mountPage = (relPath: string): MiniPageInstance => {
    load(resolveFile(baseDir, relPath))
    const def = registeredPages.get(relPath)
    if (!def) throw new Error(`Page not registered: ${relPath}`)
    const instance: MiniPageInstance = {
      ...def,
      data: structuredClone((def.data ?? {}) as Record<string, unknown>),
      setData(patch: Record<string, unknown>, cb?: () => void) {
        Object.assign(this.data, patch)
        cb?.()
      },
      selectComponent(selector: string) {
        return options.selectComponent?.(selector, this) ?? null
      },
    }
    return instance
  }

  return {
    load: (relPath: string) => load(resolveFile(baseDir, relPath)),
    mountPage,
  }
}

describe('Built WeChat dist/ runtime & page smoke tests', () => {
  beforeAll(() => {
    if (!fs.existsSync(path.join(distDir, 'vendor/sdk/runtime.js'))) {
      execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root })
    }
  })

  it('keeps non-Chinese locales in subpackage and updates mounted pages when async locale loads on cold start', async () => {
    const mainI18nCode = fs.readFileSync(path.join(distDir, 'i18n/index.js'), 'utf8')
    expect(mainI18nCode).not.toContain('Campus Study Assistant')
    expect(fs.existsSync(path.join(distDir, 'packages/account/i18n/en-US.js'))).toBe(true)
    expect(fs.existsSync(path.join(distDir, 'packages/account/i18n/ar-EG.js'))).toBe(true)

    const host = createMiniProgramHost(
      distDir,
      {
        getStorageSync: (k: string) => (k === 'stuhelper.locale' ? 'en-US' : ''),
        setStorageSync: () => {},
        removeStorageSync: () => {},
        setNavigationBarTitle: () => {},
        getWindowInfo: () => ({ statusBarHeight: 20, windowWidth: 390 }),
        getMenuButtonBoundingClientRect: () => ({ top: 24, height: 32, left: 300, right: 380 }),
      },
      { asyncOnlySubpackage: true },
    )
    const distRuntime = host.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => unknown
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }
    distRuntime.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      request(opts: { url: string; success: (res: { statusCode: number; data: string }) => void }) {
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ api_version: 1, capabilities: [] }) })
          return
        }
        opts.success({ statusCode: 401, data: JSON.stringify({ code: 'unauthenticated' }) })
      },
    })

    const i18n = host.load('i18n/index.js') as {
      loadLocale: (locale: string) => Promise<{ tabs: { home: string } }>
    }
    const homePage = host.mountPage('pages/home/index.js')
    ;(homePage.onShow as () => void)()
    // Before async subpackage finishes, fallback is zh-CN.
    expect((homePage.data.t as { tabs: { home: string } }).tabs.home).toBe('首页')

    // Once subpackage en-US finishes async load, already-visible home page updates reactively.
    await i18n.loadLocale('en-US')
    expect((homePage.data.t as { tabs: { home: string } }).tabs.home).toBe('Home')
  })

  it('wires official t-captcha plugin in dist/ and completes formal Guard challenge without onHide self-cancellation', async () => {
    const distAppJson = JSON.parse(fs.readFileSync(path.join(distDir, 'app.json'), 'utf8')) as {
      plugins?: Record<string, { provider: string; version: string }>
    }
    const distChallengeJson = JSON.parse(fs.readFileSync(path.join(distDir, 'pages/guard/challenge/index.json'), 'utf8')) as {
      usingComponents?: Record<string, string>
    }
    const distChallengeWxml = fs.readFileSync(path.join(distDir, 'pages/guard/challenge/index.wxml'), 'utf8')
    expect(distAppJson.plugins?.captcha?.provider).toBe('wx1fe8d9a3cb067a75')
    expect(distChallengeJson.usingComponents?.['t-captcha']).toBe('plugin://captcha/t-captcha')
    expect(distChallengeWxml).toContain('<t-captcha')
    expect(distChallengeWxml).toContain('bindverify="onCaptchaVerify"')

    const pages: { dir?: MiniPageInstance; challenge?: MiniPageInstance } = {}
    let pluginShowCount = 0
    let navigatedBack = 0
    let verifyCalls = 0
    let verifyPayload: Record<string, unknown> | null = null
    const seenPassHeaders: Array<string | undefined> = []
    const seenClientHeaders: Array<string | undefined> = []

    const wxStub: Record<string, unknown> = {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      setNavigationBarTitle: () => {},
      showToast: () => {},
      getWindowInfo: () => ({ statusBarHeight: 20, windowWidth: 390 }),
      getMenuButtonBoundingClientRect: () => ({ top: 24, height: 32, left: 300, right: 380 }),
      navigateTo: ({ url }: { url: string }) => {
        ;(pages.dir?.onHide as (() => void) | undefined)?.()
        const queryStr = url.split('?')[1] ?? ''
        const params = Object.fromEntries(new URLSearchParams(queryStr))
        pages.challenge = host.mountPage('pages/guard/challenge/index.js')
        ;(pages.challenge.onLoad as (q: Record<string, string>) => void)(params)
        ;(pages.challenge.onReady as () => void)()
        ;(pages.challenge.onCaptchaReady as () => void)()
      },
      navigateBack: () => {
        navigatedBack++
        ;(pages.challenge?.onUnload as (() => void) | undefined)?.()
        ;(pages.dir?.onShow as (() => void) | undefined)?.()
      },
    }

    const host = createMiniProgramHost(distDir, wxStub, {
      selectComponent: (selector, page) => {
        if (selector === '#captcha') {
          return {
            show() {
              pluginShowCount++
              // Delay user verification until after onReady & onCaptchaReady have also fired, proving show() runs only once!
              queueMicrotask(() => {
                ;(page.onCaptchaVerify as (e: unknown) => void)({
                  detail: { ret: 2, ticket: '' },
                })
                ;(page.onCaptchaVerify as (e: unknown) => void)({
                  detail: { ret: 0, ticket: 'formal_ticket' },
                })
                ;(page.onCaptchaClose as (e: unknown) => void)({
                  detail: { ret: 0 },
                })
              })
            },
          }
        }
        return null
      },
    })
    const sdkErrors = host.load('vendor/sdk/errors.js') as { ApiError: new (...args: unknown[]) => Error }
    const sdkGuard = host.load('vendor/sdk/guard.js') as { guardPassHeader: string }
    const distRuntime = host.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => {
        academic: { object: (id: string) => Promise<unknown> }
      }
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }

    const rt = distRuntime.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      request(opts: {
        url: string
        header: Record<string, string>
        success: (res: { statusCode: number; header?: Record<string, string>; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ api_version: 1, capabilities: ['catalog.directory', 'catalog.read'] }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/guard/challenges/verify')) {
          verifyCalls++
          verifyPayload = JSON.parse(String((opts as { data?: string }).data ?? '{}')) as Record<string, unknown>
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              pass_token: 'gp_formal_1',
              expires_at: '2027-01-01T00:00:00Z',
              remaining_quota: 30,
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/catalog/directory')) {
          if (new URL(opts.url).searchParams.get('after') === 'second-page') {
            opts.success({statusCode: 200, data: JSON.stringify({
              items: [{object: {id: 'c2', kind: 'course', name: 'Calculus'}, review_count: 1}],
              next: '',
            })})
            return
          }
          seenPassHeaders.push(opts.header[sdkGuard.guardPassHeader])
          seenClientHeaders.push(opts.header['X-StuHelper-Client'])
          if (opts.header[sdkGuard.guardPassHeader] !== 'gp_formal_1') {
            opts.success({
              statusCode: 403,
              data: JSON.stringify({
                code: 'forbidden',
                subcode: 'challenge_required',
                challenge: {
                  category: 'catalog.list',
                  provider: 'tencent_captcha',
                  level: 'L1',
                  nonce: 'nonce_dir_1',
                  captcha_app_id: '190000001',
                  expires_at: '2027-01-01T00:00:00Z',
                },
              }),
            })
            return
          }
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: [{ object: { id: 'c1', kind: 'course', name: 'Algorithms' }, review_count: 8 }],
              next: 'second-page',
            }),
          })
          return
        }
        opts.success({ statusCode: 404, data: JSON.stringify({ code: 'not_found' }) })
      },
    })

    pages.dir = host.mountPage('pages/directory/index.js')
    await (pages.dir.load as () => Promise<void>)()

    expect(pluginShowCount).toBe(1)
    expect(verifyCalls).toBe(1)
    expect(verifyPayload).toEqual({
      nonce: 'nonce_dir_1',
      ticket: 'formal_ticket',
      client_type: 'wechat_miniprogram',
    })
    expect(navigatedBack).toBe(1)
    expect(seenPassHeaders).toEqual([undefined, 'gp_formal_1'])
    expect(seenClientHeaders).toEqual(['wechat_miniprogram', 'wechat_miniprogram'])
    expect((pages.dir.data.courses as Array<{ name: string }>)[0]?.name).toBe('Algorithms')
    await (pages.dir.onReachBottom as () => Promise<void>)()
    expect((pages.dir.data.courses as Array<{ name: string }>).map(row => row.name)).toEqual(['Algorithms', 'Calculus'])

    let caught: unknown
    try {
      await rt.academic.object('missing')
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(sdkErrors.ApiError)

    // WebView captcha override aligns issuance header (X-StuHelper-Client: web) with verify client_type: 'web'.
    const webClientHeaders: Array<string | undefined> = []
    let webVerifyPayload: Record<string, unknown> | null = null
    const webPages: { challenge?: MiniPageInstance } = {}
    const webHost = createMiniProgramHost(distDir, {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      setNavigationBarTitle: () => {},
      navigateTo: ({ url }: { url: string }) => {
        const params = Object.fromEntries(new URLSearchParams(url.split('?')[1] ?? ''))
        webPages.challenge = webHost.mountPage('pages/guard/challenge/index.js')
        ;(webPages.challenge.onLoad as (q: Record<string, string>) => void)(params)
        ;(webPages.challenge.onWebMessage as (e: unknown) => void)({
          detail: { data: [{ ticket: 'web_ticket', randstr: '@web_rand' }] },
        })
      },
      navigateBack: () => {},
    })
    const webRtMod = webHost.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => {
        academic: { directory: (q: Record<string, unknown>) => Promise<{ items: unknown[] }> }
      }
    }
    const webStoreMod = webHost.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const webSdkGuard = webHost.load('vendor/sdk/guard.js') as { guardPassHeader: string }
    const webRt = webRtMod.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      captchaUrl: 'https://captcha.stuhelper.example.edu.cn/?v=1&app_id=1900000999&lang=ja-JP#/verify',
      storage: webStoreMod.createMemoryStorage(),
      request(opts: {
        url: string
        header: Record<string, string>
        data?: string
        success: (res: { statusCode: number; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/guard/challenges/verify')) {
          webVerifyPayload = JSON.parse(String(opts.data ?? '{}')) as Record<string, unknown>
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ pass_token: 'gp_web_1', expires_at: '2027-01-01T00:00:00Z', remaining_quota: 5 }),
          })
          return
        }
        if (opts.url.includes('/api/v1/catalog/directory')) {
          webClientHeaders.push(opts.header['X-StuHelper-Client'])
          if (opts.header[webSdkGuard.guardPassHeader] !== 'gp_web_1') {
            opts.success({
              statusCode: 403,
              data: JSON.stringify({
                code: 'forbidden',
                subcode: 'challenge_required',
                challenge: {
                  category: 'catalog.list',
                  provider: 'tencent_captcha',
                  level: 'L1',
                  nonce: 'nonce_web_1',
                  captcha_app_id: '1900001001',
                  expires_at: '2027-01-01T00:00:00Z',
                },
              }),
            })
            return
          }
          opts.success({ statusCode: 200, data: JSON.stringify({ items: [] }) })
        }
      },
    })
    await webRt.academic.directory({ kind: 'course', limit: 5 })
    const parsedWebUrl = new URL(String(webPages.challenge?.data.captchaUrl ?? ''))
    expect(parsedWebUrl.searchParams.get('v')).toBe('1')
    expect(parsedWebUrl.searchParams.getAll('app_id')).toEqual(['1900001001'])
    expect(parsedWebUrl.searchParams.getAll('lang')).toEqual(['zh-CN'])
    expect(parsedWebUrl.hash).toBe('#/verify')
    expect(webClientHeaders).toEqual(['web', 'web'])
    expect(webVerifyPayload).toEqual({
      nonce: 'nonce_web_1',
      ticket: 'web_ticket',
      randstr: '@web_rand',
      client_type: 'web',
    })
  })

  it('uses authoritative resource.download category, reuses pass on 2nd download, handles 429 headers, and aborts on logout/unload', async () => {
    const seenPassHeaders: Array<string | undefined> = []
    let openedCount = 0
    let abortedDownloads = 0
    const tempFiles = new Map<string, string>()
    const pendingStaleDownload: { finish?: () => void } = {}

    const wxStub: Record<string, unknown> = {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      setNavigationBarTitle: () => {},
      showToast: () => {},
      getFileSystemManager: () => ({
        readFileSync: (filePath: string) => tempFiles.get(filePath) ?? '',
      }),
      openDocument: () => {
        openedCount++
      },
      downloadFile: (opts: {
        url: string
        header: Record<string, string>
        success: (res: { statusCode: number; tempFilePath: string }) => void
      }) => {
        const callIndex = seenPassHeaders.length + 1
        seenPassHeaders.push(opts.header['X-Guard-Pass'])
        let headerListener: ((ev: { header: Record<string, string> }) => void) | undefined
        const task = {
          abort: () => {
            abortedDownloads++
          },
          onHeadersReceived: (cb: (ev: { header: Record<string, string> }) => void) => {
            headerListener = cb
          },
        }
        if (callIndex === 4) {
          // Stale download that settles only AFTER user signs out and unloads page.
          pendingStaleDownload.finish = () => opts.success({ statusCode: 200, tempFilePath: '/tmp/secret-a.pdf' })
          return task
        }
        queueMicrotask(() => {
          if (callIndex === 1) {
            tempFiles.set('/tmp/403.json', JSON.stringify({
              code: 'forbidden',
              subcode: 'challenge_required',
              challenge: {
                category: 'resource.download',
                provider: 'tencent_captcha',
                level: 'L1',
                nonce: 'nonce_dl_1',
                captcha_app_id: '190000001',
                expires_at: '2027-01-01T00:00:00Z',
              },
            }))
            opts.success({ statusCode: 403, tempFilePath: '/tmp/403.json' })
          } else if (callIndex === 2 || callIndex === 3) {
            opts.success({ statusCode: 200, tempFilePath: `/tmp/notes-${callIndex}.pdf` })
          } else {
            headerListener?.({ header: { 'Retry-After': '58' } })
            tempFiles.set('/tmp/429.json', JSON.stringify({ code: 'rate_limited' }))
            opts.success({ statusCode: 429, tempFilePath: '/tmp/429.json' })
          }
        })
        return task
      },
    }

    const host = createMiniProgramHost(distDir, wxStub)
    const distRuntime = host.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => {
        clearAccountCaches: () => Promise<void>
        rateLimit: { snapshot: () => { active: boolean; retryAfterSeconds: number } }
      }
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const rt = distRuntime.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      onChallenge: async () => ({ ticket: 'dl_tkt', randstr: '@dl' }),
      request(opts: { url: string; success: (res: { statusCode: number; data: string }) => void }) {
        if (opts.url.endsWith('/api/v1/guard/challenges/verify')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ pass_token: 'gp_dl_pass', expires_at: '2027-01-01T00:00:00Z', remaining_quota: 10 }),
          })
        }
      },
    })

    const detailPage = host.mountPage('packages/resources/detail/index.js')
    detailPage.setData({ resourceId: 'res_1', downloadAllowed: true })

    // 1st download hits 403 challenge -> verifies -> replays with X-Guard-Pass.
    await (detailPage.onPreviewOrDownload as () => Promise<void>)()
    // 2nd download sends X-Guard-Pass IMMEDIATELY on first request (0 extra 403s!).
    await (detailPage.onPreviewOrDownload as () => Promise<void>)()
    expect(seenPassHeaders).toEqual([undefined, 'gp_dl_pass', 'gp_dl_pass'])
    expect(openedCount).toBe(2)

    // 3rd logical download (callIndex 4): user signs out & unloads page while download is in flight.
    const staleDl = (detailPage.onPreviewOrDownload as () => Promise<void>)()
    await rt.clearAccountCaches()
    ;(detailPage.onUnload as () => void)()
    pendingStaleDownload.finish?.()
    await staleDl
    expect(abortedDownloads).toBeGreaterThanOrEqual(1)
    expect(openedCount).toBe(2)

    // 4th logical download (callIndex 5) hits 429 with Retry-After: 58 from onHeadersReceived.
    await (detailPage.onPreviewOrDownload as () => Promise<void>)()
    expect(rt.rateLimit.snapshot().retryAfterSeconds).toBe(58)
  })

  it('enforces future available_at, detects short-document scroll, and reloads on reading_version_changed in dist/', async () => {
    const confirmBodies: Array<Record<string, unknown>> = []
    let docVersion = '2026-12'

    const host = createMiniProgramHost(distDir, {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      setNavigationBarTitle: () => {},
      showToast: () => {},
      navigateBack: () => {},
      createSelectorQuery: () => ({
        in: () => ({
          select: () => ({ boundingClientRect: () => {} }),
          exec: (cb: (rects: Array<{ height: number }>) => void) => {
            // Short document: content height (200) <= scroll container height (400).
            cb([{ height: 400 }, { height: 200 }])
          },
        }),
      }),
    })
    const distRuntime = host.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => { session: { reload: () => Promise<void> } }
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const rt = distRuntime.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      request(opts: {
        url: string
        method: string
        data?: string
        success: (res: { statusCode: number; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ authenticated: true, expires_at: '2027-01-01T00:00:00Z', profile: { id: 'u1', nickname: 'U', revision: 1 } }),
          })
          return
        }
        if (opts.url.includes('/reading-confirmation') && opts.method === 'GET') {
          opts.success({ statusCode: 200, data: JSON.stringify({ required: true }) })
          return
        }
        if (opts.url.includes('/reading-confirmation') && opts.method === 'POST') {
          const isV1 = docVersion === '2026-12'
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              document: {
                slug: 'review-faq',
                title: 'Review FAQ',
                version: docVersion,
                effective_date: '2026-12-01',
                published_at: '2026-12-01T00:00:00Z',
                digest: isV1 ? sha256V1 : sha256V2,
                locale: 'zh-CN',
                html: `<h1>FAQ ${docVersion}</h1><p>Short text.</p>`,
                kind: 'help',
                available_locales: ['zh-CN'],
              },
              available_at: isV1
                ? new Date(Date.now() + 25_000).toISOString()
                : new Date(Date.now() - 1000).toISOString(),
            }),
          })
          return
        }
        if (opts.url.includes('/reading-confirmation') && opts.method === 'PUT') {
          const body = JSON.parse(String(opts.data)) as Record<string, unknown>
          confirmBodies.push(body)
          if (body.version === '2026-12') {
            docVersion = '2026-13'
            opts.success({ statusCode: 409, data: JSON.stringify({ code: 'reading_version_changed' }) })
            return
          }
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ version: '2026-13', locale: 'zh-CN', digest: sha256V2, slug: 'review-faq', confirmed_at: '2026-12-10T00:00:00Z' }),
          })
        }
      },
    })
    await rt.session.reload()

    const legalPage = host.mountPage('packages/account/legal/index.js')
    ;(legalPage.onLoad as (q: Record<string, string>) => void)({ slug: 'review-faq', confirm: '1' })
    await (legalPage.loadDocument as () => Promise<void>)()

    // Short doc auto-detected as scrolledToEnd, but future available_at blocks immediate confirmation!
    expect(legalPage.data.scrolledToEnd).toBe(true)
    expect(Number(legalPage.data.remainingSeconds)).toBeGreaterThan(0)
    await (legalPage.onConfirmReading as () => Promise<void>)()
    expect(confirmBodies).toHaveLength(0)

    // Once countdown expires, v1 hits reading_version_changed -> auto-reloads v2 with new digest.
    ;(legalPage.stopTimer as () => void)()
    legalPage.setData({ remainingSeconds: 0 })
    await (legalPage.onConfirmReading as () => Promise<void>)()
    expect(confirmBodies[0]).toEqual({ version: '2026-12', locale: 'zh-CN', digest: sha256V1, scrolled_to_end: true })
    expect((legalPage.data.doc as { version: string }).version).toBe('2026-13')

    // Submitting v2 succeeds with v2's digest.
    await (legalPage.onConfirmReading as () => Promise<void>)()
    expect(confirmBodies[1]).toEqual({ version: '2026-13', locale: 'zh-CN', digest: sha256V2, scrolled_to_end: true })
    ;(legalPage.onUnload as () => void)()
  })

  it('prevents review double-submit, preserves FAQ 409 snapshot for same account, and isolates snapshot across account switch', async () => {
    const publishCalls: Array<{ auth: string; key: string; body: Record<string, unknown> }> = []
    let backCount = 0

    const host = createMiniProgramHost(distDir, {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      setNavigationBarTitle: () => {},
      showToast: () => {},
      navigateBack: () => {
        backCount++
      },
    })
    const distRuntime = host.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => {
        tokens: { setToken: (t: string) => void }
        session: { reload: () => Promise<void> }
        clearAccountCaches: () => Promise<void>
      }
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const rt = distRuntime.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      request(opts: {
        url: string
        method: string
        header: Record<string, string>
        data?: string
        success: (res: { statusCode: number; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/auth/session')) {
          const isB = opts.header.Authorization === 'Bearer tok_b'
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: isB ? 'usr_b' : 'usr_a', nickname: isB ? 'B' : 'A', revision: 1 },
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          queueMicrotask(() =>
            opts.success({ statusCode: 200, data: JSON.stringify({ api_version: 1, capabilities: ['reviews.write'] }) }),
          )
          return
        }
        if (opts.url.endsWith('/api/v1/reviews') && opts.method === 'POST') {
          publishCalls.push({
            auth: opts.header.Authorization ?? '',
            key: opts.header['Idempotency-Key'] ?? '',
            body: JSON.parse(String(opts.data)) as Record<string, unknown>,
          })
          if (publishCalls.length === 1) {
            opts.success({ statusCode: 409, data: JSON.stringify({ code: 'review_faq_confirmation_required' }) })
            return
          }
          opts.success({ statusCode: 200, data: JSON.stringify({ id: 'rev_ok', revision: 1, state: 'published' }) })
        }
      },
    })
    rt.tokens.setToken('tok_a')
    await rt.session.reload()

    const page = host.mountPage('packages/academic/review-compose/index.js')
    ;(page.onLoad as (q: Record<string, string>) => void)({ id: 'course_1', kind: 'course' })

    // Empty title is rejected locally.
    page.setData({ title: '   ', body: 'Detailed review body' })
    await (page.onSubmit as () => Promise<void>)()
    expect(publishCalls).toHaveLength(0)

    // Rapid double tap under Account A sends only 1 POST -> hits FAQ 409.
    page.setData({ title: 'A Title', body: 'A Secret Body' })
    await Promise.all([
      (page.onSubmit as () => Promise<void>)(),
      (page.onSubmit as () => Promise<void>)(),
    ])
    expect(publishCalls).toHaveLength(1)
    expect(page.data.faqRequired).toBe(true)

    // Switch to Account B: even WITHOUT editing or calling onShow, clicking submit must wipe A's draft and send 0 POSTs!
    await rt.clearAccountCaches()
    rt.tokens.setToken('tok_b')
    await rt.session.reload()
    await (page.onSubmit as () => Promise<void>)()
    expect(publishCalls).toHaveLength(1)
    expect(page.data.title).toBe('')
    expect(page.data.body).toBe('')
    expect(page.data.faqRequired).toBe(false)

    // Only after Account B enters fresh content can Account B submit with a brand-new idempotency key.
    page.setData({ title: 'B Title', body: 'B Own Body' })
    await (page.onSubmit as () => Promise<void>)()
    expect(publishCalls).toHaveLength(2)
    expect(publishCalls[1]?.auth).toBe('Bearer tok_b')
    expect(publishCalls[1]?.body.title).toBe('B Title')
    expect(publishCalls[1]?.body.body).toBe('B Own Body')
    expect(publishCalls[1]?.key).not.toBe(publishCalls[0]?.key)
    expect(backCount).toBe(1)
  })

  it('binds the community post retry key to the submitted channel and school', async () => {
    const host = createMiniProgramHost(distDir, {})
    const storage = (host.load('services/storage.js') as typeof import('../src/services/storage')).createMemoryStorage()
    storage.set('stuhelper.bearer_token', 'synthetic')
    const keys: string[] = []
    const rt = (host.load('services/runtime.js') as typeof import('../src/services/runtime')).bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn', storage,
      request(opts) {
        if (opts.method === 'POST') keys.push(opts.header['Idempotency-Key'] ?? '')
        opts.success({ statusCode: 503, data: JSON.stringify({ code: 'unavailable' }) })
      },
    })
    await rt.setSchoolId('a')
    const page = host.mountPage('packages/community/compose/index.js')
    ;(page.onLoad as (args: object) => void)({})
    page.setData({ title: 'Test', body: 'Post' })
    const submit = () => (page.onSubmit as () => Promise<void>)()
    await submit()
    await submit()
    ;(page.onPickChannel as (e: object) => void)({ currentTarget: { dataset: { channel: 'campus' } } })
    await submit()
    expect(keys).toHaveLength(3)
    expect(keys[0]).toBeTruthy()
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[1])
    await rt.setSchoolId('b')
    await submit()
    expect(keys).toHaveLength(3)
    expect(page.data.body).toBe('')
  })

  it('keeps a notification preview on summary failure without inventing an unread total or date', async () => {
    const host = createMiniProgramHost(distDir, {})
    const mem = (host.load('services/storage.js') as typeof import('../src/services/storage')).createMemoryStorage()
    mem.set('stuhelper.bearer_token', 'synthetic')
    let status: 'down' | 'bad' | 'ok' | 'empty' = 'down'
    const rt = (host.load('services/runtime.js') as typeof import('../src/services/runtime')).bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: mem,
      request(opts) {
        const { pathname } = new URL(opts.url)
        const send = (data: unknown, statusCode = 200) => opts.success({ statusCode, data: JSON.stringify(data) })
        if (pathname.endsWith('/system/capabilities')) return send({ api_version: 1, capabilities: ['notifications.inbox'] })
        if (pathname.endsWith('/auth/session')) {
          return send({ authenticated: true, expires_at: '2030-01-01T00:00:00Z', profile: { id: 'member', nickname: 'Tester', revision: 1 } })
        }
        if (pathname.endsWith('/unread-count')) {
          if (status === 'down') return send({ code: 'unavailable' }, 503)
          if (status === 'bad') return send({ count: 99, by_box: {}, by_type: {} })
          const count = status === 'empty' ? 0 : 41
          return send({ count, by_box: { interaction: count, review: 0, verification: 0, system: 0 },
            by_type: { interaction: count, business: 0, security: 0, account: 0 } })
        }
        if (pathname.endsWith('/notifications')) {
          if (status === 'empty') return send({ items: [], next_cursor: '' })
          return send({ items: [{
            id: 'one', type: 'interaction', source_module: 'reviews', title_key: 'notifications.interaction.reply',
            title_params: { content_id: 'r1', content_name: 'Test review', content_name_state: 'available' },
            target: { kind: 'review', id: 'r1' }, target_status: 'accessible', count: 3,
            created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-03T10:00:00Z', read_at: null,
          }], next_cursor: 'more' })
        }
        return send({}, 404)
      },
    })
    await rt.session.reload()
    const page = host.mountPage('pages/messages/index.js')
    let lastCount: number | null = null
    for (const state of ['down', 'bad', 'ok', 'down', 'empty'] as const) {
      status = state
      await rt.queryClient.invalidateQueries()
      await (page.refresh as () => Promise<void>)()
      if (state === 'down' || state === 'bad') {
        expect(page.data.notifyUnread).toBe(lastCount)
        expect(page.data.previewFailed).toBe(true)
        expect(page.data.latestSysText).toContain('Test review')
      } else {
        expect(page.data.previewFailed).toBe(false)
        lastCount = state === 'empty' ? 0 : 41
        expect(page.data.notifyUnread).toBe(lastCount)
      }
      expect(rt.getUnreadNotifications()).toBe(lastCount)
      if (state === 'empty') expect(page.data.latestSysTime).toBe('')
      else {
        expect(page.data.latestSysTime).toContain('12-03')
        expect(page.data.latestSysText).toContain('3')
      }
    }
    // A fresh home tab needs the badge before the inbox has ever been visited.
    rt.queryClient.clear()
    status = 'ok'
    const home = host.mountPage('pages/home/index.js')
    let badge: number | null = null
    home.getTabBar = () => ({ syncLocale() { badge = rt.getUnreadNotifications() } })
    await (home.refresh as () => Promise<void>)()
    await expect.poll(() => badge, { timeout: 1000 }).toBe(41)
  })

  it('opens only supported and accessible notification destinations without repeating a read', async () => {
    const destinations: string[] = []
    const host = createMiniProgramHost(distDir, {
      setNavigationBarTitle() {},
      navigateTo({ url }: { url: string }) { destinations.push(url) },
    })
    const storage = (host.load('services/storage.js') as typeof import('../src/services/storage')).createMemoryStorage()
    storage.set('stuhelper.bearer_token', 'synthetic')
    let writes = 0
    const rt = (host.load('services/runtime.js') as typeof import('../src/services/runtime')).bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn', storage,
      request(opts) {
        const path = new URL(opts.url).pathname
        const send = (data: unknown) => opts.success({ statusCode: 200, data: JSON.stringify(data) })
        if (path.endsWith('/system/capabilities')) return send({ api_version: 1, capabilities: ['notifications.inbox', 'resources.read', 'community.posts.read'] })
        if (path.endsWith('/auth/session')) return send({ authenticated: true, expires_at: '2030-01-01T00:00:00Z', profile: { id: 'member', nickname: 'Tester', revision: 1 } })
        if (opts.method !== 'GET') writes++
        const stamp = '2026-12-01T10:00:00Z'
        return send({ items: ['resource', 'community_comment', 'resource', 'verification_application'].map((kind, i) => ({
          id: String(i), type: 'interaction', source_module: 'reviews', title_key: 'notifications.interaction.reply',
          title_params: { context_id: 'root-1' }, target: { kind, id: 'item:+1' },
          target_status: i === 2 ? 'unavailable' : 'accessible', count: 1, created_at: stamp, read_at: stamp,
        })), next_cursor: '' })
      },
    })
    await rt.session.reload()
    const page = host.mountPage('packages/account/notifications/index.js')
    await (page.onShow as () => Promise<void>)()
    expect(page.data.items).toHaveLength(4)
    for (const id of ['0', '1', '2', '3', 'missing']) {
      await (page.onMarkRead as (event: object) => Promise<void>)({ currentTarget: { dataset: { id } } })
    }
    expect(writes).toBe(0)
    expect(destinations).toEqual(['/packages/resources/detail/index?id=item%3A%2B1', '/packages/community/post/index?id=root-1'])
  })

  it('resumes personal lists after a failed cursor and clears the rows on a school change', async () => {
    const host = createMiniProgramHost(distDir, { setNavigationBarTitle() {} })
    const mem = (host.load('services/storage.js') as typeof import('../src/services/storage')).createMemoryStorage()
    mem.set('stuhelper.bearer_token', 'synthetic')
    const reads: string[] = []
    let failNext = true
    const rt = (host.load('services/runtime.js') as typeof import('../src/services/runtime')).bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: mem,
      request(opts) {
        const { pathname, searchParams } = new URL(opts.url)
        const send = (data: unknown, statusCode = 200) => opts.success({ statusCode, data: JSON.stringify(data) })
        if (pathname.endsWith('/system/capabilities')) {
          return send({ api_version: 1, capabilities: ['favorites.manage', 'reviews.read', 'notifications.inbox'] })
        }
        if (pathname.endsWith('/auth/session')) {
          return send({ authenticated: true, expires_at: '2030-01-01T00:00:00Z', profile: { id: 'test-user', nickname: 'Tester', revision: 1 } })
        }
        const notification = pathname.endsWith('/notifications')
        const cursor = searchParams.get(notification ? 'cursor' : 'after') || ''
        reads.push(cursor)
        if (cursor && failNext) {
          failNext = false
          return send({ code: 'unavailable' }, 503)
        }
        const id = cursor ? 'second' : 'first'
        const next = cursor ? '' : 'page/+2'
        const created_at = '2026-12-01T10:00:00Z'
        if (notification) {
          return send({ items: [{
            id, type: 'interaction', source_module: 'reviews', title_key: 'notifications.interaction.reply',
            title_params: { content_id: 'course-1' }, target: { kind: 'review', id: 'review-1' },
            target_status: 'accessible', count: 1, created_at, read_at: null,
          }], next_cursor: next })
        }
        const item = { id, kind: 'course', target_id: 'course-1', title: 'Linear Algebra', revision: 1 }
        if (pathname.endsWith('/favorites/items')) return send({ items: [{ ...item, folder_id: 'main', created_at }], next })
        if (pathname.endsWith('/reviews/me/entries')) return send({ items: [{ ...item, body: 'Text', published_at: created_at }], next })
        return send({}, 404)
      },
    })
    await rt.session.reload()
    for (const route of ['account/favorites', 'academic/my-reviews', 'account/notifications']) {
      reads.length = 0
      failNext = true
      const page = host.mountPage(`packages/${route}/index.js`)
      const call = (method: string) => (page[method] as () => Promise<void>)()
      await call('onShow')
      expect(page.data.error, route).toBe('')
      expect(page.data.next, route).toBe('page/+2')
      await call('onLoadMore')
      expect(page.data.error).toBeTruthy()
      expect(page.data.items).toMatchObject([{ id: 'first' }])
      await Promise.all([call('onRetry'), call('onLoadMore')])
      expect(page.data.error).toBe('')
      expect(page.data.items).toMatchObject([{ id: 'first' }, { id: 'second' }])
      expect(page.data.next).toBe('')
      await call('onReachBottom')
      expect(reads).toEqual(['', 'page/+2', 'page/+2'])
      await rt.setSchoolId(route)
      expect(page.data.items).toEqual([])
      expect(page.data.error).toBe((page.data.t as import('../src/i18n/index').Messages).app.scopeChanged)
      await call('onUnload')
    }
  })

  it('opens mentor, course and resource entries in their respective detail pages', () => {
    const targets: string[] = []
    const host = createMiniProgramHost(distDir, { navigateTo: ({ url }: {url: string}) => targets.push(url) })
    const profile = host.mountPage('pages/me/index.js')
    for (const kind of ['mentor', 'course', 'resource', 'unsupported']) {
      ;(profile.onOpenTarget as (event: unknown) => void)({ currentTarget: { dataset: { kind, id: 'test:1' } } })
    }
    const reviews = host.mountPage('packages/academic/my-reviews/index.js')
    ;(reviews.onOpenTarget as (event: unknown) => void)({ currentTarget: { dataset: { kind: 'mentor', id: 'teacher:2' } } })
    expect(targets).toEqual([
      '/packages/academic/teacher/index?id=test%3A1',
      '/packages/academic/course/index?id=test%3A1',
      '/packages/resources/detail/index?id=test%3A1',
      '/packages/academic/teacher/index?id=teacher%3A2',
    ])
  })

  it('renders favorite titles, localized kinds and a way out of truncated profile previews', () => {
    const read = (file: string) => fs.readFileSync(path.join(distDir, file), 'utf8')
    const profile = read('pages/me/index.wxml')
    const favorites = read('packages/account/favorites/index.wxml')
    for (const template of [profile, favorites]) {
      expect(template).not.toContain('item.target_name')
      expect(template).not.toContain('|| item.target_id')
      expect(template).toContain('item.title')
    }
    expect(favorites).not.toContain('>{{item.kind}}<')
    expect(profile).not.toContain('{{favorites.length}}')
    expect(profile).not.toContain('{{myReviews.length}}')
    expect(profile).toContain('favoritesNext')
    expect(profile).toContain('reviewsNext')
    expect(read('packages/academic/my-reviews/index.wxml')).toContain('item.published_at')
  })

  it('cold-start direct subpages wait for session restore, home re-localizes loaded cards on locale ready, and 429 cooldown clears cleanly', async () => {
    // 1. Direct cold-start entry to favorites & my-reviews when capabilities resolves BEFORE session.reload().
    const sessionResolvers: Array<() => void> = []
    let favCalls = 0
    let myReviewCalls = 0
    const wxSub = {
      setNavigationBarTitle: () => {},
      showToast: () => {},
    }
    const hostSub = createMiniProgramHost(distDir, wxSub)
    const rtMod = hostSub.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => unknown
    }
    const storeMod = hostSub.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const mem = storeMod.createMemoryStorage() as { set: (k: string, v: string) => void }
    mem.set('stuhelper.bearer_token', 'tok_cold')
    rtMod.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: mem,
      request(opts: {
        url: string
        success: (res: { statusCode: number; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ api_version: 1, capabilities: ['favorites.manage', 'reviews.read'] }) })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          sessionResolvers.push(() => {
            opts.success({
              statusCode: 200,
              data: JSON.stringify({
                authenticated: true,
                expires_at: '2027-01-01T00:00:00Z',
                profile: { id: 'user_cold', nickname: 'Cold Member', school_id: 'buaa', revision: 1 },
              }),
            })
          })
          return
        }
        if (opts.url.includes('/api/v1/favorites')) {
          favCalls++
          opts.success({ statusCode: 200, data: JSON.stringify({ items: [{ id: 'f1', kind: 'course', title: 'Algebra', target_id: 'c1', revision: 1, folder_id: 'default', created_at: '2026-12-01T00:00:00Z' }] }) })
          return
        }
        if (opts.url.includes('/api/v1/reviews')) {
          myReviewCalls++
          opts.success({ statusCode: 200, data: JSON.stringify({ items: [{ id: 'r1', title: 'Great' }] }) })
        }
      },
    })
    const favPage = hostSub.mountPage('packages/account/favorites/index.js')
    const myRevPage = hostSub.mountPage('packages/academic/my-reviews/index.js')
    ;(favPage.onShow as () => void)()
    ;(myRevPage.onShow as () => void)()
    await new Promise((r) => setTimeout(r, 20))
    for (const fn of sessionResolvers) fn()
    await new Promise((r) => setTimeout(r, 30))
    expect(favCalls).toBe(1)
    expect(myReviewCalls).toBe(1)
    expect(favPage.data.error).toBe('')
    expect(myRevPage.data.error).toBe('')

    // 2. Cold-start en-US home re-localizes already-loaded course cards once en-US finishes loading,
    //    and 429 Retry-After: 1 clears BOTH rateLimitText and error once the countdown reaches 0.
    const storageMap = new Map<string, string>([['stuhelper.locale', 'en-US']])
    const wxHome = {
      getStorageSync: (k: string) => storageMap.get(k) ?? '',
      setStorageSync: (k: string, v: string) => { storageMap.set(k, String(v)) },
      removeStorageSync: (k: string) => { storageMap.delete(k) },
      getWindowInfo: () => ({ statusBarHeight: 20, windowWidth: 390 }),
      getMenuButtonBoundingClientRect: () => ({ top: 24, height: 32, left: 300, right: 380 }),
    }
    const hostHome = createMiniProgramHost(distDir, wxHome, { asyncOnlySubpackage: true })
    const i18nMod = hostHome.load('i18n/index.js') as { loadLocale: (locale: string) => Promise<unknown> }
    const homeRtMod = hostHome.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => unknown
    }
    const homeStoreMod = hostHome.load('services/storage.js') as { createMemoryStorage: () => unknown }
    homeRtMod.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: homeStoreMod.createMemoryStorage(),
      request(opts: {
        url: string
        success: (res: { statusCode: number; header?: Record<string, string>; data: string }) => void
      }) {
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({ statusCode: 401, data: JSON.stringify({ code: 'unauthenticated' }) })
          return
        }
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ api_version: 1, capabilities: ['catalog.directory', 'resources.read'] }) })
          return
        }
        if (opts.url.includes('/api/v1/catalog/directory')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: [{
                object: { id: 'c_en', kind: 'course', name: 'Linear Algebra' },
                review_count: 10,
                recommendation: 'strongly_recommended',
              }],
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/resources')) {
          opts.success({
            statusCode: 429,
            header: { 'Retry-After': '1' },
            data: JSON.stringify({ code: 'rate_limited', retry_after_seconds: 1 }),
          })
        }
      },
    })
    const homePage = hostHome.mountPage('pages/home/index.js')
    ;(homePage.onShow as () => void)()
    await new Promise((r) => setTimeout(r, 40))
    // Courses loaded while zh-CN fallback was active; 429 cooldown is active without polluting `error`.
    expect((homePage.data.hotCourses as Array<{ recommendationLabel: string }>)[0]?.recommendationLabel).toBe('强烈推荐')
    expect(homePage.data.rateLimitSeconds).toBeGreaterThan(0)
    expect(homePage.data.error).toBe('')

    // Subpackage en-US finishes loading -> already-loaded course card re-localizes to English!
    await i18nMod.loadLocale('en-US')
    expect((homePage.data.hotCourses as Array<{ recommendationLabel: string }>)[0]?.recommendationLabel).toBe('Strongly recommended')

    // Wait past 1-second 429 cooldown -> BOTH rateLimitSeconds/rateLimitText and error are empty!
    await new Promise((r) => setTimeout(r, 1250))
    expect(homePage.data.rateLimitSeconds).toBe(0)
    expect(homePage.data.rateLimitText).toBe('')
    expect(homePage.data.error).toBe('')
    ;(homePage.onUnload as () => void)()
  })

  it('clears Account A private next-class schedule immediately on switch to Account B and re-localizes directory category filters', async () => {
    // 1. Account A loads next-class schedule on home; switch to Account B with delayed B schedule ->
    //    Account A's course & classroom MUST disappear synchronously on the first frame of onShow().
    let releaseBSchedule!: () => void
    const wxAcc = {
      getStorageSync: () => '',
      setStorageSync: () => {},
      removeStorageSync: () => {},
      getWindowInfo: () => ({ statusBarHeight: 20, windowWidth: 390 }),
      getMenuButtonBoundingClientRect: () => ({ top: 24, height: 32, left: 300, right: 380 }),
    }
    const hostAcc = createMiniProgramHost(distDir, wxAcc)
    const rtMod = hostAcc.load('services/runtime.js') as {
      bootstrapRuntime: (opts: Record<string, unknown>) => {
        tokens: { setToken: (t: string) => void }
        session: { reload: () => Promise<void> }
        clearAccountCaches: () => Promise<void>
      }
    }
    const storeMod = hostAcc.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const rt = rtMod.bootstrapRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: storeMod.createMemoryStorage(),
      request(opts: {
        url: string
        header: Record<string, string>
        success: (res: { statusCode: number; data: string }) => void
      }) {
        const isB = opts.header.Authorization === 'Bearer tok_b'
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: isB ? 'usr_b' : 'usr_a', nickname: isB ? 'User B' : 'User A', school_id: 'buaa', revision: 1 },
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ api_version: 1, capabilities: ['catalog.enrollments', 'resources.read'] }) })
          return
        }
        if (opts.url.includes('/api/v1/catalog/me/next-class-day')) {
          if (!isB) {
            opts.success({
              statusCode: 200,
              data: JSON.stringify({
                state: 'available',
                date: '2026-12-10',
                items: [{ course_id: 'c_a', course_name: 'Account A Secret Seminar', location: 'Room A-101', teacher: 'Prof A', start_time: '08:00', period_label: '1-2' }],
              }),
            })
            return
          }
          releaseBSchedule = () => {
            opts.success({
              statusCode: 200,
              data: JSON.stringify({
                state: 'available',
                date: '2026-12-10',
                items: [{ course_id: 'c_b', course_name: 'Account B Calculus', location: 'Room B-202', teacher: 'Prof B', start_time: '10:00', period_label: '3-4' }],
              }),
            })
          }
          return
        }
        if (opts.url.includes('/api/v1/resources/categories')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: [{ id: 'cat_notes', names: { 'zh-CN': '课堂资料', 'en-US': 'Class notes' } }],
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/resources')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ items: [], total: 0, next_cursor: '' }) })
        }
      },
    })
    rt.tokens.setToken('tok_a')
    await rt.session.reload()

    const homePage = hostAcc.mountPage('pages/home/index.js')
    ;(homePage.onShow as () => void)()
    await new Promise((r) => setTimeout(r, 30))
    expect((homePage.data.nextClasses as Array<{ course_name: string }>)[0]?.course_name).toBe('Account A Secret Seminar')

    // Switch to Account B while B's schedule response is delayed -> A's schedule MUST be cleared immediately!
    await rt.clearAccountCaches()
    rt.tokens.setToken('tok_b')
    await rt.session.reload()
    ;(homePage.onShow as () => void)()
    expect(homePage.data.nextClasses).toEqual([])
    expect(homePage.data.nextClassDate).toBe('')
    await new Promise((r) => setTimeout(r, 20))
    releaseBSchedule()
    await new Promise((r) => setTimeout(r, 20))
    expect((homePage.data.nextClasses as Array<{ course_name: string }>)[0]?.course_name).toBe('Account B Calculus')
    ;(homePage.onUnload as () => void)()

    // 2. Directory resource category pills re-localize when switching zh-CN -> en-US.
    const i18nMod = hostAcc.load('i18n/index.js') as { setLocale: (l: string) => Promise<unknown> }
    const dirPage = hostAcc.mountPage('pages/directory/index.js')
    dirPage.setData({ tab: 'resource' })
    ;(dirPage.onShow as () => void)()
    await new Promise((r) => setTimeout(r, 30))
    expect((dirPage.data.categories as Array<{ id: string; label: string }>)[0]?.label).toBe('课堂资料')

    await i18nMod.setLocale('en-US')
    ;(dirPage.onShow as () => void)()
    expect((dirPage.data.categories as Array<{ id: string; label: string }>)[0]?.label).toBe('Class notes')
    ;(dirPage.onUnload as () => void)()
  })

  it('runs built createRuntime domain batchers in a VM without global URL/Request/Response/Headers', async () => {
    const seenRequests: Array<{ url: string; clientHeader: string | undefined }> = []
    const host = createMiniProgramHost(
      distDir,
      {
        getStorageSync: () => '',
        setStorageSync: () => {},
        removeStorageSync: () => {},
      },
      { isolatedNoBrowserGlobals: true },
    )
    const distRuntime = host.load('services/runtime.js') as {
      createRuntime: (opts: Record<string, unknown>) => {
        batchers: {
          catalogObjects: { fetch: (id: string) => Promise<{ id: string; name: string } | undefined> }
        }
      }
    }
    const distStorage = host.load('services/storage.js') as { createMemoryStorage: () => unknown }
    const rt = distRuntime.createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: distStorage.createMemoryStorage(),
      request(opts: {
        url: string
        header: Record<string, string>
        success: (res: { statusCode: number; header?: Record<string, string>; data: string }) => void
      }) {
        seenRequests.push({ url: opts.url, clientHeader: opts.header['X-StuHelper-Client'] })
        opts.success({
          statusCode: 200,
          header: { 'content-type': 'application/json' },
          data: JSON.stringify({ items: [{ id: 'c1', kind: 'course', name: 'No-URL Course' }] }),
        })
      },
    })

    const found = await rt.batchers.catalogObjects.fetch('c1')
    expect(found?.name).toBe('No-URL Course')
    expect(seenRequests).toEqual([
      {
        url: 'https://stuhelper.example.edu.cn/api/v1/catalog/objects/lookup?ids=c1',
        clientHeader: 'wechat_miniprogram',
      },
    ])
  })
})
