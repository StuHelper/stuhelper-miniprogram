import { createGuardDomain } from '@stuhelper/sdk/domains/guard'
import { ApiError, type GuardChallenge } from '@stuhelper/sdk/errors'
import {
  GuardChallengeCoordinator,
  type ChallengeHandler,
  type ChallengeProof,
} from '@stuhelper/sdk/guard'
import type { HttpClient } from '@stuhelper/sdk/transport'
import { getLocale, getMessages } from '../i18n/index'

export interface RateLimitState {
  active: boolean
  retryAfterSeconds: number
  untilMs: number
}

export type RateLimitListener = (state: RateLimitState) => void

/**
 * Tracks 429 rate_limited cooldown windows returned by the backend Guard
 * so pages can render a live countdown timer and block retries until expiry.
 */
export class RateLimitTracker {
  private untilMs = 0
  private readonly now: () => number
  private readonly listeners = new Set<RateLimitListener>()

  constructor(now: () => number = () => Date.now()) {
    this.now = now
  }

  record(error: unknown): RateLimitState | null {
    if (!(error instanceof ApiError) || !error.isRateLimited) return null
    return this.recordSeconds(error.retryAfter ?? 1)
  }

  recordSeconds(rawSeconds: number): RateLimitState {
    const seconds = Math.max(1, Math.ceil(Number.isFinite(rawSeconds) ? rawSeconds : 1))
    const nextUntil = this.now() + seconds * 1000
    if (nextUntil > this.untilMs) {
      this.untilMs = nextUntil
    }
    const snap = this.snapshot()
    this.emit(snap)
    return snap
  }

  clear(): void {
    if (this.untilMs === 0) return
    this.untilMs = 0
    this.emit(this.snapshot())
  }

  remainingSeconds(): number {
    const delta = this.untilMs - this.now()
    return delta > 0 ? Math.ceil(delta / 1000) : 0
  }

  snapshot(): RateLimitState {
    const retryAfterSeconds = this.remainingSeconds()
    return {
      active: retryAfterSeconds > 0,
      retryAfterSeconds,
      untilMs: retryAfterSeconds > 0 ? this.untilMs : 0,
    }
  }

  subscribe(listener: RateLimitListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(state: RateLimitState): void {
    for (const listener of this.listeners) {
      listener(state)
    }
  }
}

export function parseRetryAfterHeader(raw: string | undefined, nowMs: number = Date.now()): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/^\d+$/.test(trimmed)) {
    const sec = Number(trimmed)
    return Number.isFinite(sec) && sec > 0 ? sec : null
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    const delta = Math.ceil((dateMs - nowMs) / 1000)
    return delta > 0 ? delta : null
  }
  return null
}

/**
 * Binds a 1-second live countdown interval to a page callback while a 429 cooldown is active.
 * Returns a cleanup function to be called from `onHide` / `onUnload`.
 */
export function bindRateLimitCountdown(
  tracker: RateLimitTracker,
  onTick: (state: RateLimitState) => void,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined

  const stopTimer = () => {
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }

  const sync = () => {
    const snap = tracker.snapshot()
    onTick(snap)
    if (snap.active && timer === undefined) {
      timer = setInterval(() => {
        const next = tracker.snapshot()
        onTick(next)
        if (!next.active) stopTimer()
      }, 1000)
    } else if (!snap.active) {
      stopTimer()
    }
  }

  const unsub = tracker.subscribe(() => sync())
  sync()

  return () => {
    unsub()
    stopTimer()
  }
}

export interface PendingChallengeSession {
  readonly id: string
  readonly challenge: GuardChallenge
  readonly locale: string
  readonly captchaUrl: string
  resolve(proof: ChallengeProof | null): void
}

let challengeSeq = 0
const pendingChallenges = new Map<string, PendingChallengeSession>()
let registeredWechatHandler: ChallengeHandler | undefined

export function getPendingChallenge(id: string): PendingChallengeSession | undefined {
  return pendingChallenges.get(id)
}

export function hasActiveGuardChallenge(): boolean {
  return pendingChallenges.size > 0
}

export function resolvePendingChallenge(id: string, proof: ChallengeProof | null): boolean {
  const entry = pendingChallenges.get(id)
  if (!entry) return false
  pendingChallenges.delete(id)
  entry.resolve(proof)
  return true
}

/**
 * Registers a custom WeChat Mini Program captcha plugin handler
 * (e.g. Tencent Captcha plugin component) for 403 challenge_required flows.
 */
export function registerWechatChallengeHandler(handler: ChallengeHandler | undefined): void {
  registeredWechatHandler = handler
}

/**
 * Builds the default host challenge handler backed by `/pages/guard/challenge/index`,
 * which coordinates either a registered WeChat Tencent Captcha plugin component
 * (`onCaptchaVerify`) or an explicitly configured external captcha web-view URL
 * without ever transmitting Bearer session tokens or fabricating nonexistent routes.
 */
export function createWechatPageChallengeHandler(getCaptchaBaseUrl: () => string): ChallengeHandler {
  return (challenge, signal) => {
    if (signal?.aborted) return Promise.resolve(null)
    if (registeredWechatHandler) {
      return registeredWechatHandler(challenge, signal)
    }
    if (typeof wx === 'undefined' || typeof wx.navigateTo !== 'function') {
      return Promise.resolve(null)
    }

    const id = `gc_${++challengeSeq}`
    const locale = getLocale()
    const configuredBase = getCaptchaBaseUrl().trim()
    let captchaUrl = ''
    if (configuredBase) {
      const hashIdx = configuredBase.indexOf('#')
      const withoutHash = hashIdx >= 0 ? configuredBase.slice(0, hashIdx) : configuredBase
      const hashFragment = hashIdx >= 0 ? configuredBase.slice(hashIdx) : ''
      const queryIdx = withoutHash.indexOf('?')
      const originPath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash
      const existingQuery = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : ''
      const reserved = new Set(['app_id', 'level', 'category', 'lang'])
      const keptPairs = existingQuery
        ? existingQuery.split('&').filter((part) => {
            if (!part) return false
            const eq = part.indexOf('=')
            const rawKey = eq >= 0 ? part.slice(0, eq) : part
            let decodedKey = rawKey
            try {
              decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '))
            } catch {
              // Keep rawKey when percent-encoding is malformed.
            }
            return !reserved.has(decodedKey)
          })
        : []
      keptPairs.push(
        `app_id=${encodeURIComponent(challenge.captcha_app_id)}`,
        `level=${encodeURIComponent(challenge.level)}`,
        `category=${encodeURIComponent(challenge.category)}`,
        `lang=${encodeURIComponent(locale)}`,
      )
      captchaUrl = `${originPath}?${keptPairs.join('&')}${hashFragment}`
    }

    return new Promise<ChallengeProof | null>((resolve) => {
      let settled = false
      const finish = (proof: ChallengeProof | null) => {
        if (settled) return
        settled = true
        pendingChallenges.delete(id)
        signal?.removeEventListener('abort', onAbort)
        resolve(proof)
      }
      const onAbort = () => {
        finish(null)
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
        const top = pages[pages.length - 1]
        if (top && top.route === 'pages/guard/challenge/index' && pages.length > 1) {
          wx.navigateBack()
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      pendingChallenges.set(id, {
        id,
        challenge,
        locale,
        captchaUrl,
        resolve: finish,
      })

      wx.navigateTo({
        url: `/pages/guard/challenge/index?id=${encodeURIComponent(id)}`,
        fail: () => finish(null),
      })
    })
  }
}

export interface CreateMiniProgramGuardOptions {
  getHttp: () => HttpClient
  getCaptchaUrl: () => string
  onChallenge?: ChallengeHandler
  now?: () => number
}

/**
 * Builds the shared GuardChallengeCoordinator wired to POST /api/v1/guard/challenges/verify.
 * Concurrent 403 challenge_required requests suspend behind one captcha prompt and replay
 * with the issued X-Guard-Pass token once verified.
 */
export function createMiniProgramGuard(options: CreateMiniProgramGuardOptions): GuardChallengeCoordinator {
  const defaultHandler = createWechatPageChallengeHandler(options.getCaptchaUrl)
  return new GuardChallengeCoordinator({
    now: options.now,
    onChallenge: (challenge, signal) => {
      if (options.onChallenge) return options.onChallenge(challenge, signal)
      return defaultHandler(challenge, signal)
    },
    verifyChallenge: (input, signal) =>
      createGuardDomain(options.getHttp().apiClientOptions({ guard: undefined })).verifyChallenge(
        {
          nonce: input.nonce,
          ticket: input.ticket,
          randstr: input.randstr,
          client_type: input.client_type === 'web' ? 'web' : 'wechat_miniprogram',
        },
        signal,
      ),
  })
}

export function formatGuardErrorMessage(error: unknown, rateLimit?: RateLimitTracker): string {
  const messages = getMessages()
  if (error instanceof ApiError && error.isRateLimited) {
    const snap = rateLimit?.record(error)
    const sec = snap?.retryAfterSeconds ?? Math.max(1, Math.ceil(error.retryAfter ?? 1))
    return messages.guard.rateLimited.replace('{seconds}', String(sec))
  }
  if (error instanceof ApiError && (error.code === 'challenge_required' || error.code === 'challenge_cancelled' || error.code === 'challenge_timeout')) {
    return messages.guard.challengeRequired
  }
  if (error instanceof ApiError && error.denied) {
    return messages.app.loginRequired
  }
  return messages.app.unavailable
}

/**
 * Records 429 cooldown into the live tracker without writing a stale countdown string into page `error`.
 * Returns the formatted error message for non-429 errors, or `''` when handled by the cooldown banner.
 */
export function recordRateLimitOrFormatError(error: unknown, rateLimit: RateLimitTracker): string {
  if (error instanceof ApiError && error.isRateLimited) {
    rateLimit.record(error)
    return ''
  }
  return formatGuardErrorMessage(error, rateLimit)
}
