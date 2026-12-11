export type BoyaDescBlock =
  | { type: 'rich'; html: string }
  | { type: 'image'; src: string; alt: string }

const DROP_BLOCK_RE = /<(script|style|iframe|object|embed|svg|form|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi
const DROP_VOID_RE = /<(?:meta|link|input|base|source)\b[^>]*\/?>/gi
const IMG_TAG_RE = /<img\b([^>]*?)\/?>/gi

function decodeEntities(raw: string): string {
  return raw
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

export function normalizeBoyaDescImageUrl(raw: string | undefined): string {
  const val = decodeEntities(raw ?? '').trim()
  if (!val) return ''
  const lower = val.toLowerCase()
  if (lower.includes('spacer.gif')) return ''
  if (lower.startsWith('blob:') || lower.startsWith('data:') || lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('file:')) {
    return ''
  }
  if (val.startsWith('/sscv/')) {
    return `https://bykc.buaa.edu.cn${val}`
  }
  if (val.startsWith('/assets/') && !val.startsWith('//')) {
    return val
  }
  if (lower.startsWith('http://bykc.buaa.edu.cn/')) {
    return `https://${val.slice('http://'.length)}`
  }
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return val
  }
  return ''
}

function readAttr(attrs: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = re.exec(attrs)
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
}

function sanitizeRichFragment(fragment: string): string {
  let cleaned = fragment
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+(?:on[a-z0-9_-]+|style|class|id|width|height|align|bgcolor|color)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/<\/?(?:span|font)\b[^>]*>/gi, '')
    .replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_m, q1: string | undefined, q2: string | undefined) => {
      const href = decodeEntities((q1 ?? q2 ?? '').trim())
      return /^https?:\/\//i.test(href) ? `<a href="${href}">` : '<span>'
    })
    .replace(/<\/p>\s*<p>\s*<\/p>/gi, '</p>')

  const textOnly = cleaned.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim()
  if (!textOnly) return ''
  cleaned = cleaned.replace(/<p\b[^>]*>/gi, '<p style="margin:0 0 8px 0;line-height:1.65;">')
  return cleaned.trim()
}

export function parseBoyaRichDescription(
  rawHtml?: string,
  plainText?: string,
): { blocks: BoyaDescBlock[]; images: string[] } {
  const source = (rawHtml ?? '').trim()
  if (!source) {
    const text = (plainText ?? '').trim()
    if (!text) return { blocks: [], images: [] }
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
    const html = escaped
      .split(/\n+/)
      .filter((line) => line.trim())
      .map((line) => `<p style="margin:0 0 8px 0;line-height:1.65;">${line.trim()}</p>`)
      .join('')
    return { blocks: html ? [{ type: 'rich', html }] : [], images: [] }
  }

  const sanitizedSource = source
    .replace(DROP_BLOCK_RE, '')
    .replace(DROP_VOID_RE, '')

  const blocks: BoyaDescBlock[] = []
  const images: string[] = []
  const seenImages = new Set<string>()
  let cursor = 0

  IMG_TAG_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = IMG_TAG_RE.exec(sanitizedSource)) !== null) {
    const before = sanitizeRichFragment(sanitizedSource.slice(cursor, match.index))
    if (before) {
      blocks.push({ type: 'rich', html: before })
    }
    const attrs = match[1] ?? ''
    const src = normalizeBoyaDescImageUrl(readAttr(attrs, 'src'))
    const alt = decodeEntities(readAttr(attrs, 'alt'))
    if (src) {
      blocks.push({ type: 'image', src, alt })
      if (!seenImages.has(src)) {
        seenImages.add(src)
        images.push(src)
      }
    }
    cursor = match.index + match[0].length
  }

  const tail = sanitizeRichFragment(sanitizedSource.slice(cursor))
  if (tail) {
    blocks.push({ type: 'rich', html: tail })
  }

  if (blocks.length === 0 && plainText?.trim()) {
    return parseBoyaRichDescription('', plainText)
  }

  return { blocks, images }
}
