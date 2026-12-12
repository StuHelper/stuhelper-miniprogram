import { RequestController } from './abort'
import { onLocaleReady, pageLocaleData, type Messages } from '../i18n/index'
import { bindRateLimitCountdown, hasActiveGuardChallenge } from './guard'
import { getRuntime } from './runtime'

interface PageState {
  visible: boolean
  suspended?: boolean
  stopCooldown?: () => void
  read?: AbortController
  detachLocale?: () => void
  detachScope?: () => void
}
const instances = new WeakMap<object, PageState>()

function instance(page: object) {
  let state = instances.get(page)
  if (!state) {
    state = { visible: true }
    instances.set(page, state)
  }
  return state
}

export function stopRead(page: object) {
  instances.get(page)?.read?.abort()
}

/** Stop a page's previous read without cancelling another observer of the same query. */
export function beginRead(page: object) {
  const state = instance(page)
  state.read?.abort()
  state.read = new RequestController()
  return state.read.signal
}

/** An outstanding write belongs to this page instance, even if a new page opens at the same URL. */
export function pageAction(page: object, scoped = true) {
  const state = instance(page)
  const scope = scoped ? getRuntime().getScopeSignal() : undefined
  return () => instances.get(page) === state && !scope?.aborted
}

export function isVisible(page: object) {
  return instances.get(page)?.visible === true
}

type View = WechatMiniprogram.Page.TrivialInstance

/** Hidden pages keep their view and drafts, but must still clear them on logout or school changes. */
export function registerPage<D extends WechatMiniprogram.Page.DataOption, C extends WechatMiniprogram.Page.CustomOption>(
  definition: WechatMiniprogram.Page.Options<D, C>,
  options: {
    scoped?: boolean
    cooldown?: boolean
    title?: (t: Messages) => string
    preserve?: (keyof D)[]
  } = {},
) {
  function watch(page: View) {
    const state = instance(page)
    if (options.scoped === false || state.detachScope) return
    const signal = getRuntime().getScopeSignal()
    const reset = () => {
      state.read?.abort()
      state.suspended = false
      const fresh = pageLocaleData()
      const patch: Record<string, unknown> = { ...definition.data, ...fresh }
      for (const key of options.preserve ?? []) delete patch[String(key)]
      if ('error' in patch) patch.error = fresh.t.app.scopeChanged
      page.setData(patch)
      page.onScopeReset?.()
      state.detachScope = undefined
      watch(page)
    }
    signal.addEventListener('abort', reset, { once: true })
    state.detachScope = () => signal.removeEventListener('abort', reset)
  }

  Page({
    ...definition,
    onLoad(this: View, query: Record<string, string | undefined>) {
      watch(this)
      return definition.onLoad?.call(this, query)
    },
    onShow(this: View) {
      watch(this)
      const state = instance(this)
      state.visible = true
      state.detachLocale?.()
      const updateLocale = () => {
        const locale = pageLocaleData()
        this.setData(locale)
        if (options.title) wx.setNavigationBarTitle({ title: options.title(locale.t) })
        if (options.cooldown && this.data.rateLimitSeconds > 0) {
          this.setData({ rateLimitText: locale.t.guard.rateLimited.replace('{seconds}', String(this.data.rateLimitSeconds)) })
        }
      }
      if (options.title) updateLocale()
      state.detachLocale = onLocaleReady(() => {
        updateLocale()
        this.onLocaleChange?.()
      })
      if (options.cooldown) {
        state.stopCooldown?.()
        state.stopCooldown = bindRateLimitCountdown(getRuntime().rateLimit, ({ retryAfterSeconds: seconds }) => {
          this.setData({
            rateLimitSeconds: seconds,
            rateLimitText: seconds ? this.data.t.guard.rateLimited.replace('{seconds}', String(seconds)) : '',
          })
        })
      }
      if (state.suspended) {
        state.suspended = false
        return
      }
      return definition.onShow?.call(this)
    },
    onHide(this: View) {
      const state = instance(this)
      state.visible = false
      state.detachLocale?.()
      state.stopCooldown?.()
      state.suspended = hasActiveGuardChallenge()
      if (!state.suspended) state.read?.abort()
      return definition.onHide?.call(this)
    },
    onUnload(this: View) {
      const state = instances.get(this)
      instances.delete(this)
      state?.stopCooldown?.()
      state?.detachLocale?.()
      state?.detachScope?.()
      state?.read?.abort()
      return definition.onUnload?.call(this)
    },
  })
}
