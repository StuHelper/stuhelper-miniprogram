import { ApiError } from '@stuhelper/sdk/errors'
import type { WechatLoginResult } from '@stuhelper/sdk/session'
import type { Runtime } from './runtime'
import { PENDING_BIND_KEY } from './storage'

export type WechatSignInOutcome =
  | { kind: 'member' }
  | { kind: 'consent' }
  | { kind: 'bind_required'; bindUrl: string }

/**
 * Step 1 of WeChat Mini Program sign-in.
 * Calls the backend with the short-lived `wx.login()` code.
 * Never guesses an existing SSO account; unbound identities return `bind_required`
 * and enter the explicit `<web-view>` Casdoor OIDC binding flow.
 */
export async function completeWechatCodeLogin(runtime: Runtime, code: string): Promise<WechatSignInOutcome> {
  if (!code || code.trim().length === 0) throw new ApiError('invalid_input')
  const result: WechatLoginResult = await runtime.session.api.wechatMiniProgramLogin(code)
  if (result.status === 'bind_required') {
    runtime.storage.set(PENDING_BIND_KEY, result.bind_token)
    return { kind: 'bind_required', bindUrl: result.bind_url }
  }
  runtime.storage.remove(PENDING_BIND_KEY)
  runtime.tokens.setToken(result.access_token)
  await runtime.session.reload()
  return result.consent_required || runtime.session.state.state === 'consent'
    ? { kind: 'consent' }
    : { kind: 'member' }
}

/**
 * Step 2 after `<web-view>` explicit binding confirmation.
 * Atomically exchanges the short-lived one-time `exchange_code` + originating `bind_token`
 * for an opaque Bearer session token. Cancelled or missing callbacks never write a token.
 */
export async function completeWechatBindCallback(
  runtime: Runtime,
  exchangeCode: string | undefined,
  cancelled = false,
): Promise<{ kind: 'member' | 'consent' }> {
  const bindToken = runtime.storage.get(PENDING_BIND_KEY)
  runtime.storage.remove(PENDING_BIND_KEY)
  if (cancelled) throw new ApiError('cancelled')
  if (!exchangeCode || !bindToken) throw new ApiError('invalid_input')

  const exchanged = await runtime.session.api.wechatMiniProgramExchange(bindToken, exchangeCode)
  runtime.tokens.setToken(exchanged.access_token)
  await runtime.session.reload()
  return exchanged.consent_required || runtime.session.state.state === 'consent'
    ? { kind: 'consent' }
    : { kind: 'member' }
}

export async function signOutMiniProgram(runtime: Runtime, all: boolean) {
  try {
    await runtime.session.api.signOut(all)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
  } finally {
    runtime.tokens.clearToken()
    runtime.storage.remove(PENDING_BIND_KEY)
    runtime.session.invalidate()
  }
}

export function wxLoginCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.login({
      success(res) {
        if (res.code) resolve(res.code)
        else reject(new ApiError('network'))
      },
      fail() {
        reject(new ApiError('network'))
      },
    })
  })
}
