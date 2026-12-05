import { describe, expect, it } from 'vitest'
import { feature } from '@stuhelper/sdk/capabilities'
import { ApiError } from '@stuhelper/sdk/errors'
import { Mutation, setIdGenerator } from '@stuhelper/sdk/mutation'
import type { WechatRequestOptions } from '@stuhelper/sdk/transport/wechat'
import { completeWechatBindCallback, completeWechatCodeLogin } from '../src/services/auth'
import { createRuntime } from '../src/services/runtime'
import { createMemoryStorage, PENDING_BIND_KEY, TOKEN_KEY } from '../src/services/storage'

describe('Mini Program native client scenarios (CLIENT-01..CLIENT-05)', () => {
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
    let attempt = 0
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        attempt++
        keys.push(opts.header['Idempotency-Key'] ?? '')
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
    const payload = { kind: 'course', target_id: 'c_1', body: 'Great lectures' }

    await expect(
      mutation.run('POST /api/v1/reviews:c_1', payload, (body, key) => rt.academic.publish(body, key)),
    ).rejects.toBeInstanceOf(ApiError)
    expect(mutation.uncertain).toBe(true)

    const result = await mutation.run('POST /api/v1/reviews:c_1', payload, (body, key) => rt.academic.publish(body, key))
    expect(result.id).toBe('rev_1')
    expect(keys).toEqual(['mp-idem-1', 'mp-idem-1'])
  })

  it('hides disabled module capabilities while server remains authoritative', async () => {
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
      request(opts: WechatRequestOptions) {
        opts.success({
          statusCode: 200,
          data: JSON.stringify({
            api_version: 1,
            capabilities: ['catalog.read', 'reviews.read'],
          }),
        })
      },
    })
    await rt.capabilities.load()
    expect(rt.capabilities.has(feature.catalog)).toBe(true)
    expect(rt.capabilities.has(feature.favorites)).toBe(false)
    expect(rt.capabilities.has(feature.wallet)).toBe(false)
  })

  it('serves built-in demo data when no real backend URL is configured', async () => {
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage: createMemoryStorage(),
    })
    expect(rt.isDemo).toBe(true)
    await rt.session.reload()
    expect(rt.session.state.state).toBe('member')
    const dir = await rt.academic.directory({ kind: 'course', sort: 'hot', limit: 5 })
    expect(dir.items.length).toBeGreaterThan(0)
    const first = dir.items[0]
    expect(first).toBeDefined()
    const [course, reviews] = await Promise.all([
      rt.academic.object(first!.id),
      rt.academic.reviews({ kind: 'course', target_id: first!.id, limit: 20 }),
    ])
    expect(course.name).toBeTruthy()
    expect(reviews.items.length).toBeGreaterThan(0)

    const [cats, resPage] = await Promise.all([
      rt.resources.categories(),
      rt.resources.list({ limit: 10 }),
    ])
    expect(cats.length).toBeGreaterThan(0)
    expect(resPage.items.length).toBeGreaterThan(0)
    const resItem = await rt.resources.item(resPage.items[0]!.id)
    expect(resItem.current?.metadata.title).toBeTruthy()

    const createdPost = rt.community.createPost({
      channel: 'course',
      title: '测试帖子',
      body: '正文内容',
      tags: ['选课'],
      anonymous: false,
      author: '林知夏',
    })
    expect(rt.community.getPost(createdPost.id)?.title).toBe('测试帖子')
    const sentMsg = rt.community.sendMessage('grp-ds', '你好同学们', '林知夏')
    expect(sentMsg?.text).toBe('你好同学们')
  })
})
