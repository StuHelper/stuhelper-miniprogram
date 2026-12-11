import { describe, expect, it } from 'vitest'
import zhCN from '../src/i18n/locales/zh-CN.json'
import { normalizeNotification } from '../src/services/mappers'
import { normalizeBoyaDescImageUrl, parseBoyaRichDescription } from '../src/packages/community/boya-rich'
import { encodeQrPngBytes } from '../src/packages/community/qr-png'

describe('miniprogram community audit remediation', () => {
  it('encodes QR payload into a valid standalone PNG byte buffer', () => {
    const png = encodeQrPngBytes('https://bykc.buaa.edu.cn/sign?id=123')
    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const marker = new TextDecoder().decode(png.slice(12, 16))
    expect(marker).toBe('IHDR')
    const iend = new TextDecoder().decode(png.slice(png.length - 8, png.length - 4))
    expect(iend).toBe('IEND')
  })

  it('builds structured rich-text nodes and rejects non-https external or /assets/ image URLs', () => {
    expect(normalizeBoyaDescImageUrl('/sscv/poster.png')).toBe('https://bykc.buaa.edu.cn/sscv/poster.png')
    expect(normalizeBoyaDescImageUrl('http://bykc.buaa.edu.cn/img/1.png')).toBe('https://bykc.buaa.edu.cn/img/1.png')
    expect(normalizeBoyaDescImageUrl('http://evil.example/a.png')).toBe('')
    expect(normalizeBoyaDescImageUrl('/assets/local.png')).toBe('')

    const parsed = parseBoyaRichDescription(
      '<p>Hello<script>alert(1)</script><img src="/sscv/a.png" alt="ok"><img src="http://evil.example/x.png"></p>',
    )
    expect(parsed.images).toEqual(['https://bykc.buaa.edu.cn/sscv/a.png'])
    expect(parsed.blocks).toEqual([
      {
        type: 'rich',
        nodes: [
          {
            name: 'p',
            attrs: { style: 'margin:0 0 8px 0;line-height:1.65;' },
            children: [{ type: 'text', text: 'Hello' }],
          },
        ],
      },
      { type: 'image', src: 'https://bykc.buaa.edu.cn/sscv/a.png', alt: 'ok' },
    ])
  })

  it('preserves contextId and targetStatus in normalizeNotification', () => {
    const item = normalizeNotification(
      {
        id: 'n1',
        title_key: 'notifications.interaction.reply',
        created_at: '2026-12-12T00:00:00Z',
        read_at: null,
        target: {
          kind: 'community_comment',
          id: 'c1',
          context_id: 'p1',
          status: 'accessible',
        },
      } as never,
      zhCN,
    )
    expect(item.targetKind).toBe('community_comment')
    expect(item.targetId).toBe('c1')
    expect(item.contextId).toBe('p1')
    expect(item.targetStatus).toBe('accessible')
    expect(item.isRead).toBe(false)
  })
})
