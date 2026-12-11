import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import QRCode from 'qrcode'
import { sanitizeQrPayload } from '../../services/community'

const QR_CACHE_LIMIT = 30
let coldStartPruned = false

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i]!
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false)
  return out
}

/**
 * Encodes a clean black-and-white QR matrix (from `qrcode`) into a compact
 * 1-bit grayscale PNG (`Uint8Array`) using stored zlib blocks — deterministic
 * across every WeChat runtime and Node/Vitest without Canvas or DOM APIs.
 */
export function encodeQrPngBytes(payload: string, scale = 6, margin = 4): Uint8Array {
  const clean = sanitizeQrPayload(payload)
  if (!clean) throw new Error('Invalid QR payload')
  const { modules } = QRCode.create(clean, { errorCorrectionLevel: 'M' })
  const count = modules.size
  const size = (count + margin * 2) * scale
  const rowBytes = Math.ceil(size / 8)
  const raw = new Uint8Array((rowBytes + 1) * size)

  for (let y = 0; y < size; y += 1) {
    const rowOff = y * (rowBytes + 1)
    raw[rowOff] = 0 // PNG filter type 0 (None)
    raw.fill(0xff, rowOff + 1, rowOff + 1 + rowBytes)
    const mr = Math.floor(y / scale) - margin
    if (mr < 0 || mr >= count) continue
    for (let mc = 0; mc < count; mc += 1) {
      if (!modules.get(mr, mc)) continue
      const x0 = (mc + margin) * scale
      for (let dx = 0; dx < scale; dx += 1) {
        const x = x0 + dx
        raw[rowOff + 1 + (x >> 3)]! &= ~(0x80 >> (x & 7))
      }
    }
  }

  // Wrap raw scanlines in stored zlib blocks (max 65535 bytes per block).
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])]
  for (let off = 0; off < raw.length; off += 65535) {
    const end = Math.min(off + 65535, raw.length)
    const len = end - off
    const last = end >= raw.length ? 1 : 0
    const hdr = new Uint8Array(5)
    hdr[0] = last
    hdr[1] = len & 0xff
    hdr[2] = (len >>> 8) & 0xff
    const nlen = (~len) & 0xffff
    hdr[3] = nlen & 0xff
    hdr[4] = (nlen >>> 8) & 0xff
    blocks.push(hdr, raw.subarray(off, end))
  }
  const adlerBuf = new Uint8Array(4)
  new DataView(adlerBuf.buffer).setUint32(0, adler32(raw), false)
  blocks.push(adlerBuf)

  const zlibLen = blocks.reduce((acc, b) => acc + b.length, 0)
  const zlibData = new Uint8Array(zlibLen)
  let pos = 0
  for (const b of blocks) {
    zlibData.set(b, pos)
    pos += b.length
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, size, false)
  ihdrView.setUint32(4, size, false)
  ihdr[8] = 1 // 1-bit grayscale
  ihdr[9] = 0 // grayscale

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const cIHDR = pngChunk('IHDR', ihdr)
  const cIDAT = pngChunk('IDAT', zlibData)
  const cIEND = pngChunk('IEND', new Uint8Array(0))
  const png = new Uint8Array(sig.length + cIHDR.length + cIDAT.length + cIEND.length)
  let offset = 0
  for (const part of [sig, cIHDR, cIDAT, cIEND]) {
    png.set(part, offset)
    offset += part.length
  }
  return png
}

function qrCacheDir(): string {
  const root = typeof wx !== 'undefined' && wx.env?.USER_DATA_PATH ? wx.env.USER_DATA_PATH : ''
  return root ? `${root}/qr-cache` : ''
}

export function pruneQrCache(maxEntries = QR_CACHE_LIMIT): void {
  const dir = qrCacheDir()
  if (!dir || typeof wx === 'undefined') return
  const fs = wx.getFileSystemManager()
  try {
    const names = fs.readdirSync(dir)
    if (names.length <= maxEntries) return
    const entries = names.map((name) => {
      const fullPath = `${dir}/${name}`
      let mtime: number
      try {
        const stat = fs.statSync(fullPath) as WechatMiniprogram.Stats
        mtime = typeof stat?.lastModifiedTime === 'number' ? stat.lastModifiedTime : 0
      } catch {
        mtime = 0
      }
      return { fullPath, mtime }
    })
    entries.sort((a, b) => a.mtime - b.mtime)
    const removeCount = entries.length - maxEntries
    for (let i = 0; i < removeCount; i += 1) {
      try {
        fs.unlinkSync(entries[i]!.fullPath)
      } catch {
        // Ignore already-deleted files.
      }
    }
  } catch {
    // Directory may not exist yet.
  }
}

/**
 * Generates or reuses a cached local QR PNG under `${USER_DATA_PATH}/qr-cache/<hash>.png`
 * so `<image src="{{path}}" show-menu-by-longpress="{{true}}">` supports WeChat native
 * long-press scanning without leaking persistent storage past 30 files.
 */
export function renderQrPngFile(payload: string): string {
  const clean = sanitizeQrPayload(payload)
  const dir = qrCacheDir()
  if (!clean || !dir || typeof wx === 'undefined') return ''
  const fs = wx.getFileSystemManager()
  if (!coldStartPruned) {
    coldStartPruned = true
    pruneQrCache(QR_CACHE_LIMIT)
  }
  try {
    fs.mkdirSync(dir, true)
  } catch {
    // Ignore EEXIST.
  }
  const digest = bytesToHex(sha256(new TextEncoder().encode(clean))).slice(0, 24)
  const filePath = `${dir}/qr-${digest}.png`
  try {
    fs.accessSync(filePath)
    return filePath
  } catch {
    // Not cached yet; generate below.
  }
  try {
    const png = encodeQrPngBytes(clean)
    const buffer = new ArrayBuffer(png.byteLength)
    new Uint8Array(buffer).set(png)
    fs.writeFileSync(filePath, buffer)
    pruneQrCache(QR_CACHE_LIMIT)
    return filePath
  } catch {
    return ''
  }
}
