import { createSessionDomain, postSignOut } from '@stuhelper/sdk/domains/session'
import { ApiError } from '@stuhelper/sdk/errors'
import type { WechatLoginResult } from '@stuhelper/sdk/session'
import { unwrapApiResponse } from '@stuhelper/sdk/transport'
import type { Runtime } from './runtime'
import { PENDING_BIND_KEY } from './storage'

export type WechatSignInOutcome =
  | { kind: 'member' }
  | { kind: 'consent' }
  | { kind: 'bind_required'; bindUrl: string }

/**
 * Atomically transitions credentials to a freshly issued Bearer token under a caller-owned
 * monotonic auth epoch so delayed responses from earlier login attempts can never clobber
 * a newer account.
 */
async function activateSessionWithToken(
  runtime: Runtime,
  accessToken: string,
  consentHint: boolean,
  myEpoch: number,
): Promise<{ kind: 'member' | 'consent' }> {
  if (runtime.getAuthEpoch() !== myEpoch) {
    throw new ApiError('cancelled')
  }
  runtime.tokens.clearToken()
  runtime.session.invalidate()
  if (runtime.getAuthEpoch() !== myEpoch) {
    throw new ApiError('cancelled')
  }

  runtime.tokens.setToken(accessToken)
  await runtime.session.reload()
  if (runtime.getAuthEpoch() !== myEpoch) {
    throw new ApiError('cancelled')
  }

  const state = runtime.session.state.state
  if (state === 'consent') return { kind: 'consent' }
  if (state === 'member') return consentHint ? { kind: 'consent' } : { kind: 'member' }

  if (runtime.getAuthEpoch() === myEpoch) {
    runtime.tokens.clearToken()
    await runtime.clearAccountCaches()
  }
  throw new ApiError(state === 'guest' ? 'unauthenticated' : 'unavailable')
}

/**
 * Step 1 of WeChat Mini Program sign-in.
 * Establishes the monotonic auth epoch BEFORE awaiting the server response so a late
 * login reply from an earlier attempt can never overwrite a subsequent sign-in.
 */
export async function completeWechatCodeLogin(runtime: Runtime, code: string): Promise<WechatSignInOutcome> {
  if (!code || code.trim().length === 0) throw new ApiError('invalid_input')
  const myEpoch = runtime.beginAuthTransition()
  const result: WechatLoginResult = await runtime.session.api.wechatMiniProgramLogin(code)
  if (runtime.getAuthEpoch() !== myEpoch) {
    throw new ApiError('cancelled')
  }
  if (result.status === 'bind_required') {
    runtime.storage.set(PENDING_BIND_KEY, result.bind_token)
    return { kind: 'bind_required', bindUrl: result.bind_url }
  }
  return activateSessionWithToken(runtime, result.access_token, result.consent_required, myEpoch)
}

/**
 * Step 2 after `<web-view>` explicit binding confirmation.
 * Atomically exchanges the short-lived one-time `exchange_code` + originating `bind_token`
 * for an opaque Bearer session token under a monotonic auth epoch.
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

  const myEpoch = runtime.beginAuthTransition()
  const exchanged = await runtime.session.api.wechatMiniProgramExchange(bindToken, exchangeCode)
  if (runtime.getAuthEpoch() !== myEpoch) {
    throw new ApiError('cancelled')
  }
  return activateSessionWithToken(runtime, exchanged.access_token, exchanged.consent_required, myEpoch)
}

/**
 * Signs out the current account atomically without ever clobbering a newer account
 * that signs in while the server revocation call is still in flight.
 */
export async function signOutMiniProgram(runtime: Runtime, all: boolean): Promise<void> {
  const epoch = runtime.getAuthEpoch()
  const oldToken = runtime.tokens.getToken()
  const sendRevocation = async (token: string) => {
    const signOutClient = createSessionDomain(
      runtime.http.apiClientOptions({
        guard: undefined,
        onDenied: undefined,
        onUnavailable: undefined,
        etagCache: undefined,
        defaultHeaders: () => ({ Authorization: `Bearer ${token}` }),
      }),
    )
    unwrapApiResponse(await postSignOut(signOutClient, all), { write: true })
  }

  if (all) {
    if (oldToken) {
      try {
        await sendRevocation(oldToken)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
      }
    }
    if (runtime.getAuthEpoch() !== epoch || runtime.tokens.getToken() !== oldToken) return
    runtime.beginAuthTransition()
    runtime.tokens.clearToken()
    runtime.session.invalidate()
    return
  }

  runtime.beginAuthTransition()
  runtime.tokens.clearToken()
  runtime.session.invalidate()

  if (!oldToken) return
  try {
    await sendRevocation(oldToken)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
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
