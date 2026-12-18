/**
 * 生成扩展图标（public/icons/icon{16,32,48,128}.png）。
 *
 * 纯 Node 实现（zlib + 手写 PNG chunk 编码），无第三方依赖。
 * 图案：圆角方形 indigo 渐变底 + 白色思维导图符号
 * （中心点 + 三条分支 + 三个叶节点），契合 Linknest 产品形态。
 *
 * 运行：npm run icons
 */

import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public/icons')
const SIZES = [16, 32, 48, 128]

// ---------------------------------------------------------------- PNG 编码

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let crc = 0xffffffff
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  // compression / filter / interlace 均为 0

  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------------------------------------------------------------- 图案绘制

/** 点到线段的有符号距离（归一化坐标空间）。 */
function sdSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax
  const aby = by - ay
  const apx = px - ax
  const apy = py - ay
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / (abx * abx + aby * aby)))
  const dx = px - (ax + abx * t)
  const dy = py - (ay + aby * t)
  return Math.hypot(dx, dy)
}

function sdRoundedRect(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius)
  const qy = Math.abs(py - cy) - (halfH - radius)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius
}

/** 归一化场景：[0,1]^2 内绘制，返回 RGBA 像素缓冲区。 */
function renderScene(size) {
  const bgTop = [99, 102, 241] // indigo-500
  const bgBottom = [124, 58, 237] // violet-600
  const white = [255, 255, 255]

  // 中心点 + 三个叶节点 + 三条分支线（归一化坐标）。
  const center = [0.5, 0.46]
  const leaves = [
    [0.26, 0.26],
    [0.74, 0.26],
    [0.5, 0.76],
  ]
  const lineWidth = 0.032
  const centerR = 0.105
  const leafR = 0.062
  const bgHalfW = 0.46
  const bgHalfH = 0.46
  const bgRadius = 0.2
  const bgCx = 0.5
  const bgCy = 0.5

  const SAA = 4 // 每像素 4x4 超采样
  const rgba = Buffer.alloc(size * size * 4)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SAA; sy++) {
        for (let sx = 0; sx < SAA; sx++) {
          const u = (x + (sx + 0.5) / SAA) / size
          const v = (y + (sy + 0.5) / SAA) / size

          // 背景圆角矩形覆盖率（像素单位抗锯齿）。
          const bgDist = sdRoundedRect(u, v, bgCx, bgCy, bgHalfW, bgHalfH, bgRadius)
          const bgCover = clamp(0.5 - bgDist * size, 0, 1)
          if (bgCover <= 0) continue

          const t = v // 垂直渐变
          let color = [
            bgTop[0] + (bgBottom[0] - bgTop[0]) * t,
            bgTop[1] + (bgBottom[1] - bgTop[1]) * t,
            bgTop[2] + (bgBottom[2] - bgTop[2]) * t,
          ]

          // 分支线与节点圆（白色覆盖）。
          let glyphCover = 0
          for (const leaf of leaves) {
            glyphCover = Math.max(
              glyphCover,
              clamp(0.5 - (sdSegment(u, v, center[0], center[1], leaf[0], leaf[1]) - lineWidth / 2) * size, 0, 1),
              clamp(0.5 - (Math.hypot(u - leaf[0], v - leaf[1]) - leafR) * size, 0, 1),
            )
          }
          glyphCover = Math.max(
            glyphCover,
            clamp(0.5 - (Math.hypot(u - center[0], v - center[1]) - centerR) * size, 0, 1),
          )

          if (glyphCover > 0) {
            color = mix(color, white, glyphCover)
          }

          r += color[0] * bgCover
          g += color[1] * bgCover
          b += color[2] * bgCover
          a += bgCover
        }
      }
      const n = SAA * SAA
      const idx = (y * size + x) * 4
      rgba[idx] = Math.round(r / n)
      rgba[idx + 1] = Math.round(g / n)
      rgba[idx + 2] = Math.round(b / n)
      rgba[idx + 3] = Math.round((a / n) * 255)
    }
  }
  return rgba
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function mix(c1, c2, t) {
  return [c1[0] + (c2[0] - c1[0]) * t, c1[1] + (c2[1] - c1[1]) * t, c1[2] + (c2[2] - c1[2]) * t]
}

// ---------------------------------------------------------------- 主流程

mkdirSync(OUT_DIR, { recursive: true })
for (const size of SIZES) {
  const png = encodePng(size, size, renderScene(size))
  const file = resolve(OUT_DIR, `icon${size}.png`)
  writeFileSync(file, png)
  console.log(`generated ${file} (${png.length} bytes)`)
}
