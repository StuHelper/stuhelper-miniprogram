import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import type { ReviewView } from '@stuhelper/sdk/academic'

export function sampleReview(id: string, fields: Partial<ReviewView> = {}): ReviewView {
  return {
    id, root_id: id, kind: 'course', target_id: 'course-1', title: 'Calculus',
    school_id: 'example', state: 'published', can_edit: false, body: 'Review',
    published_at: '2026-12-01T10:00:00Z', revision: 1, ratings: [4, 5, 3, 4, 4],
    author: { anonymous: true, handle: 'author' }, upvotes: 1, downvotes: 0, my_vote: 0, mine: false,
    ...fields,
  }
}

export interface MiniPageInstance {
  data: Record<string, unknown>
  setData(patch: Record<string, unknown>, cb?: () => void): void
  selectComponent?: (selector: string) => unknown
  [key: string]: unknown
}

export function createMiniProgramHost(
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
          setInterval,
          clearInterval,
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
    Component: (def: { data: object; lifetimes: object; methods: object }) => {
      registeredPages.set(currentRel, { data: def.data, ...def.lifetimes, ...def.methods })
    },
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
