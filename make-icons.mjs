// Generates FounderNote light-bulb icons without any external dependencies.
import { deflateSync } from 'zlib'
import { writeFileSync } from 'fs'

// ── PNG encoder ───────────────────────────────────────────────────────────────

function crc32(buf) {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c
  }
  let c = 0xffffffff
  for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const tb = Buffer.from(type, 'ascii')
  const len = Buffer.allocUnsafe(4); len.writeUInt32BE(data.length)
  const crcInput = Buffer.concat([tb, data])
  const crc = Buffer.allocUnsafe(4); crc.writeUInt32BE(crc32(crcInput))
  return Buffer.concat([len, tb, data, crc])
}

function encodePng(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  const raw = Buffer.allocUnsafe(h * (1 + w * 4))
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, d = y * (1 + w * 4) + 1 + x * 4
      raw[d] = rgba[s]; raw[d+1] = rgba[s+1]; raw[d+2] = rgba[s+2]; raw[d+3] = rgba[s+3]
    }
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

// ── Light-bulb renderer ───────────────────────────────────────────────────────

function drawBulb(S) {
  const px = new Uint8Array(S * S * 4)  // all transparent

  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= S || y < 0 || y >= S) return
    const i = (y * S + x) * 4
    px[i] = r; px[i+1] = g; px[i+2] = b; px[i+3] = a
  }
  const get = (x, y) => { const i = (y * S + x) * 4; return px.slice(i, i+4) }

  // Proportions (all relative to S)
  const cx = S * 0.50        // bulb centre x
  const cy = S * 0.38        // bulb centre y
  const R  = S * 0.310       // bulb outer radius
  const r2 = S * 0.265       // inner radius (slightly smaller, just for neck join)

  // Rounded base dimensions
  const bx1 = Math.round(S * 0.335), bx2 = Math.round(S * 0.665)
  const by1 = Math.round(cy + R * 0.72)
  const seg = [
    { y1: by1,            y2: Math.round(S * 0.745), x1: bx1,           x2: bx2,           c: [180,170,165] },
    { y1: Math.round(S * 0.745), y2: Math.round(S * 0.800), x1: bx1+Math.round(S*0.02), x2: bx2-Math.round(S*0.02), c: [155,148,143] },
    { y1: Math.round(S * 0.800), y2: Math.round(S * 0.855), x1: bx1+Math.round(S*0.04), x2: bx2-Math.round(S*0.04), c: [130,124,120] },
    { y1: Math.round(S * 0.855), y2: Math.round(S * 0.895), x1: bx1+Math.round(S*0.06), x2: bx2-Math.round(S*0.06), c: [110,105,102] },
  ]

  // Glow halo (large, very soft amber ring behind bulb)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = x - cx, dy = y - cy, d = Math.sqrt(dx*dx + dy*dy)
    if (d < R * 1.55 && d > R * 0.9) {
      const fade = 1 - (d - R * 0.9) / (R * 0.65)
      const a = Math.round(fade * fade * 60)
      set(x, y, 255, 230, 80, a)
    }
  }

  // Main bulb (warm yellow)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = x - cx, dy = y - cy
    if (dx*dx + dy*dy <= R*R) set(x, y, 255, 214, 10)
  }

  // Neck fill (connect bulb to base)
  for (const row of seg) {
    for (let y = by1; y <= row.y2; y++) {
      for (let x = row.x1; x <= row.x2; x++) {
        const i = (y * S + x) * 4
        if (px[i+3] === 0) set(x, y, 255, 214, 10)
      }
    }
  }

  // Base segments (cool gray, slight warm tint)
  for (const { y1, y2, x1, x2, c } of seg) {
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) set(x, y, ...c)
  }

  // Filament lines inside bulb (two curved arcs for character)
  const fw = S * 0.10
  for (let t = 0; t <= 1; t += 0.005) {
    const angle = Math.PI * 0.3 + t * Math.PI * 0.4
    const fx = cx + Math.cos(angle) * fw, fy = cy + 0.15*S + Math.sin(angle) * fw * 0.6
    const dx = fx - cx, dy = fy - cy
    if (dx*dx + dy*dy < R*R) set(Math.round(fx), Math.round(fy), 220, 150, 10)
  }
  for (let t = 0; t <= 1; t += 0.005) {
    const angle = Math.PI * 0.3 + t * Math.PI * 0.4
    const fx = cx - Math.cos(angle) * fw, fy = cy + 0.15*S + Math.sin(angle) * fw * 0.6
    const dx = fx - cx, dy = fy - cy
    if (dx*dx + dy*dy < R*R) set(Math.round(fx), Math.round(fy), 220, 150, 10)
  }

  // Specular highlight (top-left, elliptical, white-ish)
  const hx = cx - R * 0.28, hy = cy - R * 0.28
  const hrx = R * 0.30, hry = R * 0.22
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x - hx) / hrx, dy = (y - hy) / hry
    if (dx*dx + dy*dy <= 1) {
      const i = (y * S + x) * 4
      if (px[i+3] > 0) {
        const d = Math.sqrt(dx*dx + dy*dy)
        const blend = (1 - d) * 0.62
        px[i]   = Math.round(px[i]   + (255 - px[i])   * blend)
        px[i+1] = Math.round(px[i+1] + (255 - px[i+1]) * blend)
        px[i+2] = Math.round(px[i+2] + (255 - px[i+2]) * blend)
      }
    }
  }

  return px
}

// ── Write icon files ──────────────────────────────────────────────────────────

const dir = 'src-tauri/icons'

for (const [size, name] of [[32,'32x32'],[128,'128x128'],[256,'128x128@2x']]) {
  const png = encodePng(size, size, drawBulb(size))
  writeFileSync(`${dir}/${name}.png`, png)
  console.log(`✓ ${name}.png`)
}

// ICO containing 16, 32 and 48px entries (PNG-inside-ICO format, supported by Windows Vista+)
const icoSizes = [16, 32, 48]
const icoPngs  = icoSizes.map(s => encodePng(s, s, drawBulb(s)))

const ENTRIES = icoSizes.length
const headerSize = 6 + ENTRIES * 16
let offset = headerSize

const header = Buffer.allocUnsafe(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(ENTRIES, 4)

const dirs = icoSizes.map((s, i) => {
  const dir = Buffer.allocUnsafe(16)
  dir[0] = s === 256 ? 0 : s
  dir[1] = s === 256 ? 0 : s
  dir[2] = 0; dir[3] = 0
  dir.writeUInt16LE(1, 4)
  dir.writeUInt16LE(32, 6)
  dir.writeUInt32LE(icoPngs[i].length, 8)
  dir.writeUInt32LE(offset, 12)
  offset += icoPngs[i].length
  return dir
})

writeFileSync(`${dir}/icon.ico`, Buffer.concat([header, ...dirs, ...icoPngs]))
console.log('✓ icon.ico')
