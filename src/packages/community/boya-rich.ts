export interface RichTextElementNode {
  name: string
  attrs?: Record<string, string>
  children?: RichTextNode[]
}

export interface RichTextTextNode {
  type: 'text'
  text: string
}

export type RichTextNode = RichTextElementNode | RichTextTextNode

export type BoyaDescBlock =
  | { type: 'rich'; nodes: RichTextNode[] }
  | { type: 'image'; src: string; alt: string }

const DROP_BLOCK_RE = /<(script|style|iframe|object|embed|svg|form|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi
const DROP_VOID_RE = /<(?:meta|link|input|base|source)\b[^>]*\/?>/gi
const IMG_TAG_RE = /<img\b([^>]*?)\/?>/gi
const TOKEN_RE = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi

const ALLOWED_INLINE = new Set(['strong', 'b', 'em', 'i', 'u', 'span'])
const ALLOWED_BLOCK = new Set(['p', 'ul', 'ol', 'li', 'blockquote', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'th', 'td'])
const UNWRAP_BLOCK = new Set(['div', 'section', 'article', 'header', 'footer'])

function decodeEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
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
  if (
    lower.startsWith('blob:') ||
    lower.startsWith('data:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return ''
  }
  if (val.startsWith('/sscv/')) {
    return `https://bykc.buaa.edu.cn${val}`
  }
  if (lower.startsWith('http://bykc.buaa.edu.cn/')) {
    return `https://${val.slice('http://'.length)}`
  }
  if (lower.startsWith('https://')) {
    return val
  }
  return ''
}

function readAttr(attrs: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = re.exec(attrs)
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim()
}

function hasVisibleText(nodes: readonly RichTextNode[]): boolean {
  for (const node of nodes) {
    if ('type' in node) {
      if (node.text.trim()) return true
    } else if (node.children && hasVisibleText(node.children)) {
      return true
    }
  }
  return false
}

function parseFragmentToNodes(fragment: string): RichTextNode[] {
  const root: RichTextElementNode = { name: 'div', children: [] }
  const stack: RichTextElementNode[] = [root]

  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(fragment)) !== null) {
    const full = match[0]
    const closing = match[1]
    const rawTag = match[2]
    const textChunk = match[4]
    if (full.startsWith('<!--')) continue
    const parent = stack[stack.length - 1]!
    if (textChunk !== undefined) {
      const text = decodeEntities(textChunk).replace(/\s+/g, ' ')
      if (text.trim() || text.includes(' ')) {
        parent.children!.push({ type: 'text', text })
      }
      continue
    }
    const tag = (rawTag ?? '').toLowerCase()
    if (!tag) continue
    if (tag === 'br') {
      if (!closing) parent.children!.push({ name: 'br' })
      continue
    }
    const mapped = UNWRAP_BLOCK.has(tag) ? 'p' : tag
    const allowed = ALLOWED_INLINE.has(mapped) || ALLOWED_BLOCK.has(mapped)
    if (!allowed) continue

    if (closing) {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.name === mapped) {
          stack.length = i
          break
        }
      }
      continue
    }

    // Prevent invalid nested <p> inside <p> or inline elements.
    if (mapped === 'p') {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.name === 'p') {
          stack.length = i
          break
        }
      }
    }
    const node: RichTextElementNode = {
      name: mapped,
      ...(mapped === 'p' ? { attrs: { style: 'margin:0 0 8px 0;line-height:1.65;' } } : {}),
      children: [],
    }
    stack[stack.length - 1]!.children!.push(node)
    if (!full.endsWith('/>')) {
      stack.push(node)
    }
  }

  const children = root.children ?? []
  return hasVisibleText(children) ? children : []
}

function plainTextToNodes(text: string): RichTextNode[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): RichTextElementNode => ({
      name: 'p',
      attrs: { style: 'margin:0 0 8px 0;line-height:1.65;' },
      children: [{ type: 'text', text: line }],
    }))
}

export function parseBoyaRichDescription(
  rawHtml?: string,
  plainText?: string,
): { blocks: BoyaDescBlock[]; images: string[] } {
  const source = (rawHtml ?? '').trim()
  if (!source) {
    const text = (plainText ?? '').trim()
    if (!text) return { blocks: [], images: [] }
    const nodes = plainTextToNodes(text)
    return { blocks: nodes.length ? [{ type: 'rich', nodes }] : [], images: [] }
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
    const before = parseFragmentToNodes(sanitizedSource.slice(cursor, match.index))
    if (before.length) {
      blocks.push({ type: 'rich', nodes: before })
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

  const tail = parseFragmentToNodes(sanitizedSource.slice(cursor))
  if (tail.length) {
    blocks.push({ type: 'rich', nodes: tail })
  }

  if (blocks.length === 0 && plainText?.trim()) {
    return parseBoyaRichDescription('', plainText)
  }

  return { blocks, images }
}
