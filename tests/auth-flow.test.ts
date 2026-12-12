import { describe, expect, it, vi } from 'vitest'
import type { ReviewInput } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError } from '@stuhelper/sdk/errors'
import { guardPassHeader } from '@stuhelper/sdk/guard'
import { Mutation, setIdGenerator } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import type { WechatRequestOptions } from '@stuhelper/sdk/transport/wechat'
import { getMessages } from '../src/i18n/index'
import { completeWechatBindCallback, completeWechatCodeLogin, signOutMiniProgram } from '../src/services/auth'
import { isCommunityChatEnabled, isCommunityFeedEnabled } from '../src/services/community'
import { formatGuardErrorMessage, parseRetryAfterHeader } from '../src/services/guard'
import {
  normalizeDirectoryItem,
  normalizeNextClassDay,
  normalizeNotification,
  normalizeOwnSchedule,
} from '../src/services/mappers'
import { createRuntime } from '../src/services/runtime'
import { createMemoryStorage, PENDING_BIND_KEY, SCHOOL_ID_KEY, TOKEN_KEY } from '../src/services/storage'

describe('Mini Program native client scenarios (CLIENT-01..CLIENT-05, CACHE/BATCH/GUARD)', () => {
  it('completes bearer session authentication and profile load without client secrets', async () => {
    const storage = createMemoryStorage()
    const seenHeaders: Array<Record<string, string>> = []
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        seenHeaders.push(opts.header)
        if (opts.url.endsWith('/api/v1/auth/wechat/miniprogram/login')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              status: 'authenticated',
              access_token: 'bearer_tok_001',
              expires_at: '2027-01-01T00:00:00Z',
              consent_required: false,
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          expect(opts.header.Authorization).toBe('Bearer bearer_tok_001')
          expect(opts.header.Cookie).toBeUndefined()
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              content_school_id: 'school-buaa',
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: 'usr_1', nickname: 'Alice', revision: 2 },
            }),
          })
        }
      },
    })

    const outcome = await completeWechatCodeLogin(rt, 'wx_code_ok')
    expect(outcome).toEqual({ kind: 'member' })
    expect(storage.get(TOKEN_KEY)).toBe('bearer_tok_001')
    expect(rt.session.state.state).toBe('member')
    expect(rt.session.state.session?.profile.nickname).toBe('Alice')
    expect(rt.getSchoolId()).toBe('school-buaa')
    await rt.clearContentCaches()
    expect(rt.getSchoolId()).toBe('school-buaa')
    expect(seenHeaders.length).toBe(2)
  })

  it('rejects cancelled or missing exchange callback without storing a session', async () => {
    const storage = createMemoryStorage()
    storage.set(PENDING_BIND_KEY, 'bt_pending')
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request() {
        throw new Error('network should not be called on cancelled callback')
      },
    })

    await expect(completeWechatBindCallback(rt, 'ex_123', true)).rejects.toMatchObject({ code: 'cancelled' })
    expect(storage.get(TOKEN_KEY)).toBeNull()
    expect(storage.get(PENDING_BIND_KEY)).toBeNull()

    await expect(completeWechatBindCallback(rt, undefined, false)).rejects.toMatchObject({ code: 'invalid_input' })
    expect(storage.get(TOKEN_KEY)).toBeNull()
  })

  it('routes unbound WeChat identity to explicit web-view binding without guessing SSO accounts', async () => {
    const storage = createMemoryStorage()
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/auth/wechat/miniprogram/login')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              status: 'bind_required',
              bind_token: 'bt_fresh_1',
              bind_url: 'https://stuhelper.example.edu.cn/api/v1/auth/wechat/miniprogram/bind?token=bt_fresh_1',
              expires_at: '2026-12-05T12:05:00Z',
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/wechat/miniprogram/exchange')) {
          expect(JSON.parse(String(opts.data))).toEqual({ bind_token: 'bt_fresh_1', exchange_code: 'ex_once_9' })
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              access_token: 'bearer_after_bind',
              expires_at: '2027-01-01T00:00:00Z',
              consent_required: true,
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              consent_required: true,
              expires_at: '2027-01-01T00:00:00Z',
            }),
          })
        }
      },
    })

    const login = await completeWechatCodeLogin(rt, 'wx_unbound_code')
    expect(login.kind).toBe('bind_required')
    expect(storage.get(TOKEN_KEY)).toBeNull()
    expect(storage.get(PENDING_BIND_KEY)).toBe('bt_fresh_1')

    const cb = await completeWechatBindCallback(rt, 'ex_once_9', false)
    expect(cb).toEqual({ kind: 'consent' })
    expect(storage.get(TOKEN_KEY)).toBe('bearer_after_bind')
    expect(rt.session.state.state).toBe('consent')
  })

  it('reuses idempotency key when review publication times out', async () => {
    let seq = 0
    setIdGenerator(() => `mp-idem-${++seq}`)
    const keys: string[] = []
    const sentBodies: unknown[] = []
    let attempt = 0
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        attempt++
        keys.push(opts.header['Idempotency-Key'] ?? '')
        sentBodies.push(JSON.parse(String(opts.data)))
        if (attempt === 1) {
          opts.fail({ errMsg: 'request:fail timeout' })
          return
        }
        opts.success({
          statusCode: 200,
          data: JSON.stringify({ id: 'rev_1', revision: 1, state: 'published' }),
        })
      },
    })
    const mutation = new Mutation()
    const originalPayload = {
      kind: 'course' as const,
      target_id: 'c_1',
      title: 'Solid Algorithms course',
      body: 'Great lectures and clear assignments',
      ratings: [5, 5, 3, 3, 4],
      signed: false,
    } as unknown as ReviewInput

    await expect(
      mutation.run('POST /api/v1/reviews:c_1', originalPayload, (body, key) => rt.academic.publish(body, key)),
    ).rejects.toBeInstanceOf(ApiError)
    expect(mutation.uncertain).toBe(true)

    const editedPayload = { ...originalPayload, body: 'Edited body should not replace original uncertain request' } as unknown as ReviewInput
    const result = await mutation.run('POST /api/v1/reviews:c_1', editedPayload, (body, key) => rt.academic.publish(body, key))
    expect(result.id).toBe('rev_1')
    expect(keys).toEqual(['mp-idem-1', 'mp-idem-1'])
    expect(sentBodies[0]).toEqual(originalPayload)
    expect(sentBodies[1]).toEqual(originalPayload)
  })

  it('hides disabled module capabilities while server remains authoritative', async () => {
    let capCalls = 0
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        capCalls++
        if (capCalls === 1) {
          opts.success({ statusCode: 503, data: JSON.stringify({ code: 'unavailable' }) })
          return
        }
        opts.success({
          statusCode: 200,
          data: JSON.stringify({
            api_version: 1,
            capabilities: ['catalog.read', 'reviews.read'],
          }),
        })
      },
    })

    // First discovery fails -> fail-closed (no capabilities granted).
    expect(await rt.ensureCapabilities()).toBe('error')
    expect(rt.hasCapability(feature.catalog)).toBe(false)
    expect(isCommunityFeedEnabled(rt.capabilities)).toBe(false)
    expect(isCommunityChatEnabled(rt.capabilities)).toBe(false)

    // Subsequent ensureCapabilities() recovers cleanly after transient 503.
    expect(await rt.ensureCapabilities()).toBe('ready')
    expect(rt.hasCapability(feature.catalog)).toBe(true)
    expect(rt.hasCapability('catalog.directory')).toBe(false)
    expect(rt.hasCapability(feature.favorites)).toBe(false)
    expect(rt.hasCapability(feature.wallet)).toBe(false)
    expect(isCommunityFeedEnabled(rt.capabilities)).toBe(false)
    expect(isCommunityChatEnabled(rt.capabilities)).toBe(false)
  })

  it('isolates query and ETag caches by account and school scope and clears atomically on sign-out or school switch', async () => {
    const storage = createMemoryStorage()
    storage.set(TOKEN_KEY, 'tok_user_a')
    storage.set(SCHOOL_ID_KEY, 'school-a')
    let catalogCalls = 0
    const seenIfNoneMatch: Array<string | undefined> = []

    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: 'usr_a', nickname: 'Alice', revision: 1 },
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/catalog/objects/course-1')) {
          catalogCalls++
          seenIfNoneMatch.push(opts.header['If-None-Match'])
          if (opts.header['If-None-Match'] === '"rev-1"') {
            opts.success({
              statusCode: 304,
              header: { 'Cache-Control': 'private, no-cache', ETag: '"rev-1"' },
              data: '',
            })
            return
          }
          opts.success({
            statusCode: 200,
            header: { 'Cache-Control': 'private, no-cache', ETag: '"rev-1"' },
            data: JSON.stringify({ id: 'course-1', kind: 'course', name: 'Algorithms' }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/logout')) {
          opts.success({ statusCode: 200, data: JSON.stringify({ signed_out: true, upstream_ended: false }) })
        }
      },
    })

    await rt.session.reload()
    const keyA = queryKeys.catalog.object(rt.scope(), 'course-1')
    expect(keyA[0]).toBe('usr_a')
    expect(keyA[1]).toBe('school-a')

    const first = await rt.fetchScoped(keyA, (signal) => rt.academic.object('course-1', signal), staleTimes.detail)
    expect(first.name).toBe('Algorithms')
    expect(catalogCalls).toBe(1)

    const cached = await rt.fetchScoped(keyA, (signal) => rt.academic.object('course-1', signal), staleTimes.detail)
    expect(cached.name).toBe('Algorithms')
    expect(catalogCalls).toBe(1)

    const negotiated = await rt.academic.object('course-1')
    expect(negotiated.name).toBe('Algorithms')
    expect(seenIfNoneMatch).toEqual([undefined, '"rev-1"'])

    await rt.setSchoolId('school-b')
    expect(rt.getSchoolId()).toBe('school-b')
    expect(rt.queryClient.getQueryData(keyA)).toBeUndefined()
    const keyB = queryKeys.catalog.object(rt.scope(), 'course-1')
    expect(keyB[1]).toBe('school-b')
    await rt.fetchScoped(keyB, (signal) => rt.academic.object('course-1', signal), staleTimes.detail)
    expect(seenIfNoneMatch[seenIfNoneMatch.length - 1]).toBeUndefined()

    await signOutMiniProgram(rt, false)
    expect(storage.get(TOKEN_KEY)).toBeNull()
    expect(rt.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('aborts in-flight Account A requests and prevents delayed A sign-out from clearing Account B', async () => {
    const storage = createMemoryStorage()
    storage.set(TOKEN_KEY, 'tok_a')
    let abortedTasks = 0
    let lookupRequests = 0
    const deferredLogoutA: { resolve?: () => void; authHeader?: string } = {}

    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      batchWindowMs: 20,
      request(opts: WechatRequestOptions) {
        if (opts.url.includes('/api/v1/catalog/objects/slow-a')) {
          return {
            abort() {
              abortedTasks++
            },
          }
        }
        if (opts.url.endsWith('/api/v1/auth/logout')) {
          deferredLogoutA.authHeader = opts.header.Authorization
          deferredLogoutA.resolve = () =>
            opts.success({ statusCode: 200, data: JSON.stringify({ signed_out: true, upstream_ended: false }) })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/wechat/miniprogram/login')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              status: 'authenticated',
              access_token: 'tok_b',
              expires_at: '2027-01-01T00:00:00Z',
              consent_required: false,
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: 'usr_b', nickname: 'Account B', revision: 1 },
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/catalog/objects/lookup')) {
          lookupRequests++
          opts.success({ statusCode: 200, data: JSON.stringify({ items: [] }) })
        }
      },
    })

    // Start an in-flight scoped read and a queued batch lookup for Account A.
    const slowReadA = rt
      .fetchScoped(
        queryKeys.catalog.object(rt.scope(), 'slow-a'),
        (signal) => rt.academic.object('slow-a', signal),
        staleTimes.detail,
      )
      .catch((err: unknown) => err)
    const batchA = rt.batchers.catalogObjects.fetch('course-a').catch((err: unknown) => err)
    await Promise.resolve()
    await Promise.resolve()

    // Initiate Account A sign-out (server logout stays in flight).
    const signOutA = signOutMiniProgram(rt, false)

    // Account B signs in BEFORE Account A's logout HTTP response returns.
    const outcome = await completeWechatCodeLogin(rt, 'wx_code_b')
    expect(outcome).toEqual({ kind: 'member' })
    expect(rt.session.state.session?.profile.id).toBe('usr_b')
    expect(storage.get(TOKEN_KEY)).toBe('tok_b')

    // Now Account A's delayed logout returns 200; it must have sent A's old token and MUST NOT clear B!
    expect(deferredLogoutA.authHeader).toBe('Bearer tok_a')
    deferredLogoutA.resolve?.()
    await signOutA
    expect(storage.get(TOKEN_KEY)).toBe('tok_b')
    expect(rt.session.state.state).toBe('member')
    expect(rt.session.state.session?.profile.id).toBe('usr_b')

    // Account A's in-flight RequestTask was genuinely aborted and queued batcher cancelled with zero HTTP calls.
    expect(abortedTasks).toBeGreaterThanOrEqual(1)
    const slowErr = await slowReadA
    expect(slowErr).toBeInstanceOf(Error)
    expect(String(slowErr)).toMatch(/cancel/i)
    expect(await batchA).toBeInstanceOf(ApiError)
    expect(lookupRequests).toBe(0)
  })

  it('rejects a delayed Account A login response that arrives after Account B has signed in', async () => {
    const storage = createMemoryStorage()
    const deferredLoginA: { resolve?: () => void } = {}

    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/auth/wechat/miniprogram/login')) {
          const body = JSON.parse(String(opts.data)) as { code: string }
          if (body.code === 'wx_code_a') {
            deferredLoginA.resolve = () =>
              opts.success({
                statusCode: 200,
                data: JSON.stringify({
                  status: 'authenticated',
                  access_token: 'tok_late_a',
                  expires_at: '2027-01-01T00:00:00Z',
                  consent_required: false,
                }),
              })
            return
          }
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              status: 'authenticated',
              access_token: 'tok_fresh_b',
              expires_at: '2027-01-01T00:00:00Z',
              consent_required: false,
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              content_school_id: 'school-b',
              expires_at: '2027-01-01T00:00:00Z',
              profile: { id: 'usr_b', nickname: 'Account B', revision: 1 },
            }),
          })
        }
      },
    })

    const loginA = completeWechatCodeLogin(rt, 'wx_code_a').catch((err: unknown) => err)
    const outcomeB = await completeWechatCodeLogin(rt, 'wx_code_b')
    expect(outcomeB).toEqual({ kind: 'member' })
    expect(storage.get(TOKEN_KEY)).toBe('tok_fresh_b')

    // Now deliver Account A's delayed login reply: must be cancelled without overwriting B.
    deferredLoginA.resolve?.()
    const errA = await loginA
    expect(errA).toBeInstanceOf(ApiError)
    expect((errA as ApiError).code).toBe('cancelled')
    expect(storage.get(TOKEN_KEY)).toBe('tok_fresh_b')
    expect(rt.session.state.session?.profile.id).toBe('usr_b')
  })

  it('rejects already-aborted externalSignal before starting fetchQuery', async () => {
    let calls = 0
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request() {
        calls++
      },
    })
    const aborted = new AbortController()
    aborted.abort()
    await expect(
      rt.fetchScoped(
        queryKeys.catalog.object(rt.scope(), 'c1'),
        (signal) => rt.academic.object('c1', signal),
        staleTimes.detail,
        aborted.signal,
      ),
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(calls).toBe(0)
  })

  it('coalesces concurrent lookup reads into one batched HTTP request via SDK batchers', async () => {
    const requestedUrls: string[] = []
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      batchWindowMs: 5,
      request(opts: WechatRequestOptions) {
        requestedUrls.push(opts.url)
        const parsed = new URL(opts.url)
        const ids = parsed.searchParams.getAll('ids').flatMap((v) => v.split(',')).filter(Boolean)
        if (opts.url.includes('/api/v1/catalog/objects/lookup')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: ids.map((id) => ({ id, kind: 'course', name: `Course ${id}` })),
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/reviews/summaries')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: ids.map((id) => ({
                target_id: id,
                kind: 'course',
                review_count: 10,
                recommendation: 'recommended',
                dimensions: [{ level: 4, ratio: 0.85, samples: 10, courses: 1 }],
              })),
            }),
          })
        }
      },
    })

    const ids20 = Array.from({ length: 20 }, (_, i) => `c${i + 1}`)
    const objects = await Promise.all(ids20.map((id) => rt.batchers.catalogObjects.fetch(id)))
    const summaries = await Promise.all(ids20.map((id) => rt.batchers.courseReviewSummaries.fetch(id)))

    expect(objects).toHaveLength(20)
    expect(objects[0]?.name).toBe('Course c1')
    expect(objects[19]?.name).toBe('Course c20')
    expect(summaries[0]?.recommendation).toBe('recommended')
    expect(requestedUrls.filter((u) => u.includes('/api/v1/catalog/objects/lookup'))).toHaveLength(1)
    expect(requestedUrls.filter((u) => u.includes('/api/v1/reviews/summaries'))).toHaveLength(1)

    requestedUrls.length = 0
    const ids120 = Array.from({ length: 120 }, (_, i) => `bulk_${i + 1}`)
    const bulk = await Promise.all(ids120.map((id) => rt.batchers.catalogObjects.fetch(id)))
    expect(bulk).toHaveLength(120)
    expect(requestedUrls.filter((u) => u.includes('/api/v1/catalog/objects/lookup'))).toHaveLength(2)
  })

  it('does not self-cancel shared query when re-running identical search key after aborting prior caller', async () => {
    const pending: Array<() => void> = []
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        pending.push(() =>
          opts.success({
            statusCode: 200,
            data: JSON.stringify({ items: [{ object: { id: 'c1', kind: 'course', name: 'Calculus' }, review_count: 5 }] }),
          }),
        )
      },
    })

    const key = queryKeys.catalog.directory(rt.scope(), { kind: 'course', q: 'calc', limit: 10 })
    const c1 = new AbortController()
    const p1 = rt.fetchScoped(key, (s) => rt.academic.directory({ kind: 'course', q: 'calc', limit: 10 }, s), staleTimes.directory, c1.signal)
    c1.abort()
    const c2 = new AbortController()
    const p2 = rt.fetchScoped(key, (s) => rt.academic.directory({ kind: 'course', q: 'calc', limit: 10 }, s), staleTimes.directory, c2.signal)
    await Promise.resolve()
    await Promise.resolve()

    pending.forEach((fn) => fn())
    await expect(p1).rejects.toMatchObject({ code: 'cancelled' })
    const res2 = await p2
    expect(res2.items).toHaveLength(1)
  })

  it('suspends concurrent 403 challenge_required requests, replays with X-Guard-Pass, and tracks 429 cooldown', async () => {
    let challengePrompts = 0
    let verifyCalls = 0
    let nowMs = 1_700_000_000_000
    const seenPassHeaders: Array<string | undefined> = []

    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      now: () => nowMs,
      onChallenge: async (challenge) => {
        challengePrompts++
        expect(challenge.category).toBe('reviews_read')
        return { ticket: 'tkt_ok', randstr: '@rand' }
      },
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/guard/challenges/verify')) {
          verifyCalls++
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              pass_token: 'gp_wechat_pass_1',
              expires_at: new Date(nowMs + 600_000).toISOString(),
              remaining_quota: 30,
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/catalog/objects/rate-limited')) {
          opts.success({
            statusCode: 429,
            header: { 'Retry-After': '18' },
            data: JSON.stringify({ code: 'rate_limited', retry_after_seconds: 18 }),
          })
          return
        }
        seenPassHeaders.push(opts.header[guardPassHeader])
        if (opts.header[guardPassHeader] !== 'gp_wechat_pass_1') {
          opts.success({
            statusCode: 403,
            data: JSON.stringify({
              code: 'challenge_required',
              challenge: {
                category: 'reviews_read',
                provider: 'tencent_captcha',
                level: 'L1',
                nonce: 'nonce_mp_1',
                captcha_app_id: '190000001',
                expires_at: new Date(nowMs + 120_000).toISOString(),
              },
            }),
          })
          return
        }
        const id = opts.url.split('/').pop() ?? 'unknown'
        opts.success({
          statusCode: 200,
          data: JSON.stringify({ id, kind: 'course', name: `Course ${id}` }),
        })
      },
    })

    const [a, b, c, d] = await Promise.all([
      rt.academic.object('c1'),
      rt.academic.object('c2'),
      rt.academic.object('c3'),
      rt.academic.object('c4'),
    ])

    expect([a.name, b.name, c.name, d.name]).toEqual(['Course c1', 'Course c2', 'Course c3', 'Course c4'])
    expect(challengePrompts).toBe(1)
    expect(verifyCalls).toBe(1)
    expect(seenPassHeaders.filter((h) => h === 'gp_wechat_pass_1')).toHaveLength(4)

    await expect(rt.academic.object('rate-limited')).rejects.toSatisfy((err: unknown) => {
      const msg = formatGuardErrorMessage(err, rt.rateLimit)
      expect(msg).toContain('18')
      expect(rt.rateLimit.snapshot()).toMatchObject({ active: true, retryAfterSeconds: 18 })
      return err instanceof ApiError && err.code === 'rate_limited'
    })
    nowMs += 19_000
    expect(rt.rateLimit.snapshot()).toEqual({ active: false, retryAfterSeconds: 0, untilMs: 0 })

    expect(parseRetryAfterHeader('25', nowMs)).toBe(25)
    expect(parseRetryAfterHeader(new Date(nowMs + 30_000).toUTCString(), nowMs)).toBe(30)
  })

  it('shares the unread summary, keeps a write receipt ahead of an older read and forgets it on school change', async () => {
    const reads: WechatRequestOptions[] = []
    const send = (opts: WechatRequestOptions, count: number) => opts.success({
      statusCode: 200,
      data: JSON.stringify({
        count, by_box: { interaction: count, review: 0, verification: 0, system: 0 },
        by_type: { interaction: count, business: 0, security: 0, account: 0 },
      }),
    })
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts) {
        if (opts.url.endsWith('/unread-count')) reads.push(opts)
        else send(opts, 0)
      },
    })
    const pending = Promise.allSettled([rt.getUnreadSummary(), rt.getUnreadSummary()])
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0))
    expect(reads).toHaveLength(1)
    await rt.markAllNotificationsRead()
    for (const read of reads) send(read, 12)
    await pending
    expect(rt.getUnreadNotifications()).toBe(0)
    expect((await rt.getUnreadSummary()).count).toBe(0)
    expect(reads).toHaveLength(1)
    await rt.setSchoolId('school-b')
    expect(rt.getUnreadNotifications()).toBeNull()
  })

  it('normalizes authoritative OpenAPI catalog, schedule, and notification schemas cleanly', async () => {
    const t = getMessages('en-US')

    // Qualitative recommendation without ratio must NOT fabricate a synthetic percentage like 95%.
    const qualitativeOnly = normalizeDirectoryItem(
      {
        object: { id: 'course_q', kind: 'course', name: 'Compiler Design', code: 'CS301', credits: 3 },
        departments: [{ id: 'd1', kind: 'department', name: 'Computer Science' }],
        review_count: 12,
        recommendation: 'strongly_recommended',
      },
      'course',
      t,
    )
    expect(qualitativeOnly.recommendPercent).toBeNull()
    expect(qualitativeOnly.recommendationLabel).toBe(t.academic.recStronglyRecommended)

    // Authoritative ratio (0..1) maps accurately to percentage.
    const withRatio = normalizeDirectoryItem(
      {
        object: { id: 'course_99', kind: 'course', name: 'Linear Algebra', code: 'MATH101', credits: 4 },
        departments: [{ id: 'd1', kind: 'department', name: 'School of Mathematics' }],
        categories: [{ id: 'cat1', kind: 'category', name: 'Core' }],
        review_count: 42,
        recommendation: 'strongly_recommended',
        dimensions: [{ level: 5, ratio: 0.92, samples: 42, courses: 1 }],
      },
      'course',
      t,
    )
    expect(withRatio).toMatchObject({
      id: 'course_99',
      name: 'Linear Algebra',
      recommendPercent: 92,
      recommendationLabel: t.academic.recStronglyRecommended,
    })

    const nextDay = normalizeNextClassDay(
      {
        state: 'available',
        date: '2026-12-10',
        time_zone: 'Asia/Shanghai',
        items: [
          {
            course_id: 'course_99',
            course_name: 'Linear Algebra',
            teachers: [{ id: 't1', kind: 'teacher', name: 'Prof. Zhang' }],
            location: 'Room 301',
            starts_at: '2026-12-10T00:00:00Z',
            start_period: 1,
            end_period: 2,
          },
        ],
      },
      t,
    )
    expect(nextDay.items[0]).toMatchObject({
      course_id: 'course_99',
      start_time: '08:00',
      teacher: 'Prof. Zhang',
    })

    const schedule = normalizeOwnSchedule(
      [
        {
          enrollment: { id: 'enr_1', course_id: 'course_99', term_id: '2026-autumn' },
          course_name: 'Linear Algebra',
          meetings: [
            {
              id: 'm1',
              time_text: 'Mon 1-2',
              location: 'Room 301',
              schedule_time: { weekday: 1, start_period: 1, end_period: 2, weeks: [1, 2] },
            },
          ],
          timetable: {
            timezone: 'Asia/Shanghai',
            periods: [{ number: 1, start: '08:00', end: '08:45' }],
          },
        } as unknown as Parameters<typeof normalizeOwnSchedule>[0][number],
      ],
      t,
    )
    expect(schedule[0]).toMatchObject({
      courseId: 'course_99',
      weekday: 1,
      startTime: '08:00',
    })

    // Authoritative dotted TitleKey + content_name enrichment + read_at semantics.
    const unreadNotif = normalizeNotification(
      {
        id: 'n1',
        type: 'interaction',
        title_key: 'notifications.interaction.reply',
        title_params: {
          content_id: 'rev_1',
          content_name: 'Linear Algebra Review',
          content_name_state: 'available',
        },
        created_at: '2026-12-10T08:00:00Z',
        read_at: null,
      } as unknown as Parameters<typeof normalizeNotification>[0],
      t,
    )
    expect(unreadNotif.isRead).toBe(false)
    expect(unreadNotif.title).toContain(t.notificationTitles.interaction_reply)
    expect(unreadNotif.title).toContain('Linear Algebra Review')

    // Authoritative Unread receipt uses `count` (not `total`).
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/notifications/unread-count')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              count: 43,
              by_box: { interaction: 10, review: 20, verification: 5, system: 8 },
              by_type: { interaction: 10, business: 20, security: 5, account: 8 },
            }),
          })
          return
        }
        if (opts.url.endsWith('/api/v1/notifications/read-all')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              count: 0,
              by_box: { interaction: 0, review: 0, verification: 0, system: 0 },
              by_type: { interaction: 0, business: 0, security: 0, account: 0 },
            }),
          })
        }
      },
    })
    expect((await rt.getUnreadSummary()).count).toBe(43)
    expect((await rt.markAllNotificationsRead()).count).toBe(0)
  })

  it('ignores delayed 401 and 403 challenge_required from before credential replacement', async () => {
    let challengePrompts = 0
    const pendingStale: Array<(status: number, data: string) => void> = []
    const storage = createMemoryStorage()
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      onChallenge: async () => {
        challengePrompts++
        return { ticket: 'tkt', randstr: 'rnd' }
      },
      request(opts: WechatRequestOptions) {
        if (opts.url.includes('/api/v1/catalog/objects/')) {
          pendingStale.push((status, data) => opts.success({ statusCode: status, data }))
          return
        }
        if (opts.url.endsWith('/api/v1/auth/session')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              authenticated: true,
              consent_required: false,
              csrf_token: 'csrf_new_tok',
              expires_at: '2030-01-01T00:00:00Z',
              profile: {
                id: 'acct-b',
                nickname: 'Account B',
                nickname_required: false,
                bio: '',
                revision: 1,
                visibility: { school: true, badge: true, department: true, grade: false, reviews: true, resources: true },
              },
            }),
          })
          return
        }
        opts.success({ statusCode: 200, data: '{}' })
      },
    })

    // Start requests before credential replacement (e.g. during transition window after cache reset).
    rt.tokens.setToken('tok_old')
    await rt.clearAccountCaches()
    const stale401 = rt.academic.object('stale-401')
    const stale403 = rt.academic.object('stale-403')
    await Promise.resolve()
    await Promise.resolve()
    expect(pendingStale).toHaveLength(2)

    // Replace credential with new account token.
    rt.tokens.setToken('tok_new')
    await rt.session.reload()
    expect(rt.session.state.state).toBe('member')

    // Deliver delayed 401 and delayed 403 challenge_required from pre-swap requests.
    pendingStale[0]?.(401, JSON.stringify({ code: 'unauthenticated' }))
    pendingStale[1]?.(
      403,
      JSON.stringify({
        code: 'challenge_required',
        challenge: {
          category: 'reviews_read',
          provider: 'tencent_captcha',
          level: 'L1',
          nonce: 'n_stale',
          captcha_app_id: '190000001',
          expires_at: '2030-01-01T00:00:00Z',
        },
      }),
    )

    await expect(stale401).rejects.toMatchObject({ code: 'cancelled' })
    await expect(stale403).rejects.toMatchObject({ code: 'cancelled' })
    expect(rt.tokens.getToken()).toBe('tok_new')
    expect(rt.session.state.state).toBe('member')
    expect(challengePrompts).toBe(0)
  })
})

it('shows the shared closed label only on signed review bylines', async () => {
  const { reviewByline } = await import('../src/services/closed-profile')
  const author = { anonymous: false, profile: { name: '已注销用户#012345678912' } }
  expect(reviewByline({ author })).toEqual({ author_label: '已注销用户#012345678912', closedAuthor: true })
  expect(reviewByline({ author: { ...author, anonymous: true } })).toEqual({ author_label: '', closedAuthor: false })
  expect(reviewByline({ author: { anonymous: false, profile: { name: 'Member' } } })).toEqual({ author_label: 'Member', closedAuthor: false })
})

it('ignores supplied names on anonymous community posts before rendering links', async () => {
  const { communityByline } = await import('../src/services/closed-profile')
  const display_name = '已注销用户#012345678912'
  expect(communityByline({ anonymous: true, display_name }, 'Anonymous')).toEqual({ authorName: 'Anonymous', closedAuthor: false })
  expect(communityByline({ anonymous: false, display_name }, 'Anonymous')).toEqual({ authorName: display_name, closedAuthor: true })
})
