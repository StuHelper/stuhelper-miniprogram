import { describe, expect, it } from 'vitest'
import type { WechatRequestOptions } from '@stuhelper/sdk/transport/wechat'
import { getMessages, setLocale } from '../src/i18n/index'
import { parseBoyaRichDescription } from '../src/packages/community/boya-rich'
import {
  aggregateAttendanceTags,
  createCommunityClient,
  formatAttendanceTag,
  formatCourseAttendance,
  isCommunityChatEnabled,
  isCommunityFeedEnabled,
  isCommunityWriteEnabled,
  sanitizeQrPayload,
} from '../src/services/community'
import { createRuntime } from '../src/services/runtime'
import { createMemoryStorage, SCHOOL_ID_KEY, TOKEN_KEY } from '../src/services/storage'

describe('Mini Program Community & Boya module', () => {
  it('gates community capabilities strictly on server capabilities without mock fallback', async () => {
    const storage = createMemoryStorage()
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        if (opts.url.endsWith('/api/v1/system/capabilities')) {
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              api_version: 1,
              capabilities: ['community.posts.read', 'community.posts.write'],
            }),
          })
          return
        }
        opts.success({ statusCode: 404, data: '{}' })
      },
    })

    expect(isCommunityFeedEnabled(rt.capabilities)).toBe(false)
    expect(isCommunityWriteEnabled(rt.capabilities)).toBe(false)
    expect(isCommunityChatEnabled(rt.capabilities)).toBe(false)

    await rt.ensureCapabilities()
    expect(isCommunityFeedEnabled(rt.capabilities)).toBe(true)
    expect(isCommunityWriteEnabled(rt.capabilities)).toBe(true)
    expect(isCommunityChatEnabled(rt.capabilities)).toBe(false)
  })

  it('routes CommunityClient requests through runtime HttpClient with Bearer auth and school scope', async () => {
    const storage = createMemoryStorage()
    storage.set(TOKEN_KEY, 'tok_comm_1')
    storage.set(SCHOOL_ID_KEY, 'school-buaa')

    const seen: Array<{ url: string; method: string; header: Record<string, string> }> = []
    const rt = createRuntime({
      baseUrl: 'https://stuhelper.example.edu.cn',
      storage,
      request(opts: WechatRequestOptions) {
        seen.push({ url: opts.url, method: opts.method ?? 'GET', header: opts.header })
        if (opts.url.includes('/api/v1/community/posts')) {
          expect(opts.url).toContain('school_id=school-buaa')
          opts.success({
            statusCode: 200,
            data: JSON.stringify({
              items: [
                {
                  id: 'post_1',
                  school_id: 'school-buaa',
                  zone: 'square',
                  channel: 'course',
                  title: 'OS Notes',
                  body: 'Great lecture',
                  state: 'published',
                  revision: 1,
                  created_at: '2026-12-12T08:00:00Z',
                  updated_at: '2026-12-12T08:00:00Z',
                },
              ],
            }),
          })
          return
        }
        if (opts.url.includes('/api/v1/community/boya/courses/bykc_1/materials')) {
          expect(opts.url).toContain('school_id=school-buaa')
          opts.success({
            statusCode: 201,
            data: JSON.stringify({
              id: 'mat_1',
              course_id: 'bykc_1',
              school_id: 'school-buaa',
              state: 'published',
              revision: 1,
              created_at: '2026-12-12T08:10:00Z',
            }),
          })
          return
        }
        opts.success({ statusCode: 404, data: '{}' })
      },
    })

    const client = createCommunityClient(rt)
    expect(client).not.toBeNull()

    const page = await client!.listPosts({ zone: 'square', channel: 'course', limit: 20 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.id).toBe('post_1')

    const receipt = await client!.createBoyaMaterial(
      'bykc_1',
      {
        attendance_tags: [{ method: 'qr', stages: ['check_in'], has_location: true }],
        check_in_attachment: { qr_payload: 'https://example.edu/boya?id=1' },
        anonymous: true,
      },
      'idem-mat-1',
    )
    expect(receipt.id).toBe('mat_1')

    expect(seen[0]?.header.Authorization).toBe('Bearer tok_comm_1')
    expect(seen[1]?.method).toBe('POST')
    expect(seen[1]?.header['Idempotency-Key']).toBe('idem-mat-1')
  })

  it('formats and aggregates Boya attendance tags in zh-CN and en-US locales', () => {
    setLocale('zh-CN')
    const zh = getMessages()
    const aggregated = aggregateAttendanceTags([
      {
        id: 'm1',
        created_at: '2026-12-10T10:00:00Z',
        state: 'published',
        attendance_tags: [{ method: 'qr', stages: ['check_in'], has_location: true }],
      },
      {
        id: 'm2',
        created_at: '2026-12-10T10:05:00Z',
        state: 'published',
        attendance_tags: [{ method: 'qr', stages: ['check_out'], has_location: true }],
      },
      {
        id: 'm3',
        created_at: '2026-12-10T10:06:00Z',
        state: 'removed',
        attendance_tags: [{ method: 'roll_call', stages: ['check_in'] }],
      },
    ])
    expect(aggregated).toEqual([{ method: 'qr', stages: ['check_in', 'check_out'], has_location: true }])
    const firstTag = aggregated[0]
    expect(firstTag).toBeDefined()
    if (firstTag) {
      expect(formatAttendanceTag(firstTag, zh)).toBe('扫码签到签退[有定位]')
    }
    expect(formatCourseAttendance({ attendance_tags: aggregated, default_sign_type: 'regular' }, zh)).toEqual({
      mode: 'mutual_aid',
      summary: '扫码签到签退[有定位]',
    })
    expect(formatCourseAttendance({ default_sign_type: 'self' }, zh)).toEqual({
      mode: 'default',
      summary: '自主签到',
    })

    setLocale('en-US')
    const en = getMessages()
    expect(en.community.title).toBe('Community')
    expect(formatCourseAttendance({}, en)).toEqual({
      mode: 'none',
      summary: en.community.attendance.none,
    })
    setLocale('zh-CN')
  })

  it('sanitizes QR payloads and Boya rich descriptions safely', () => {
    expect(sanitizeQrPayload('  https://example.edu/qr?k=1  ')).toBe('https://example.edu/qr?k=1')
    expect(sanitizeQrPayload('javascript:alert(1)')).toBeNull()
    expect(sanitizeQrPayload('data:text/html,hi')).toBeNull()
    expect(sanitizeQrPayload('bad\nline')).toBeNull()

    const parsed = parseBoyaRichDescription(
      '<p onclick="evil()">Welcome</p><script>alert(1)</script><img src="/sscv/view.png"><img src="/relative.png"><img src="//other.invalid/a.png"><img src="https://school-b.invalid/sscv/view.png" alt="Poster"><img src="spacer.gif"><img src="javascript:alert(1)">',
      'Fallback',
    )
    expect(parsed.images).toEqual(['https://school-b.invalid/sscv/view.png'])
    expect(parsed.blocks).toHaveLength(2)
    const firstBlock = parsed.blocks[0]
    expect(firstBlock?.type).toBe('rich')
    if (firstBlock && firstBlock.type === 'rich') {
      expect(firstBlock.html).toContain('Welcome')
      expect(firstBlock.html).not.toContain('onclick')
      expect(firstBlock.html).not.toContain('script')
    }
    expect(parsed.blocks[1]).toEqual({
      type: 'image',
      src: 'https://school-b.invalid/sscv/view.png',
      alt: 'Poster',
    })
  })
})
