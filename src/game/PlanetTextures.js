import * as THREE from 'three'

/**
 * 程序化行星纹理：全部在浏览器端用 Canvas 生成，无外部贴图依赖。
 * 噪声使用 512×512 的可平铺值噪声格点，配合整数倍频程保证经度方向无缝。
 */

const TAU = Math.PI * 2
const LATTICE_SIZE = 512
const MASK = LATTICE_SIZE - 1
const LATTICE = new Float32Array(LATTICE_SIZE * LATTICE_SIZE)
{
  let s = 20260419
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let i = 0; i < LATTICE.length; i++) LATTICE[i] = rnd()
}

function noise2 (x, y) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const x0 = xi & MASK
  const x1 = (xi + 1) & MASK
  const y0 = (yi & MASK) * LATTICE_SIZE
  const y1 = ((yi + 1) & MASK) * LATTICE_SIZE
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const a = LATTICE[y0 + x0]
  const b = LATTICE[y0 + x1]
  const c = LATTICE[y1 + x0]
  const d = LATTICE[y1 + x1]
  const ab = a + (b - a) * u
  const cd = c + (d - c) * u
  return ab + (cd - ab) * v
}

/** 经度方向可无缝的 fbm：x 的基本周期必须整除 512 */
function fbm (x, y, octaves = 5, gain = 0.5) {
  let sum = 0
  let amp = 1
  let norm = 0
  let fx = x
  let fy = y
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(fx, fy + i * 37.7)
    norm += amp
    amp *= gain
    fx *= 2
    fy *= 2
  }
  return sum / norm
}

/** 脊状噪声：山脊、峡谷、木星带纹 */
function ridged (x, y, octaves = 4) {
  let sum = 0
  let amp = 1
  let norm = 0
  let fx = x
  let fy = y
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(fx, fy + i * 19.3) * 2 - 1)
    sum += amp * n * n
    norm += amp
    amp *= 0.52
    fx *= 2
    fy *= 2
  }
  return sum / norm
}

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t
function mulberry32 (seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function mixRGB (out, a, b, t) {
  out[0] = mix(a[0], b[0], t)
  out[1] = mix(a[1], b[1], t)
  out[2] = mix(a[2], b[2], t)
}

function makeCanvas (w, h) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** 消除等距柱状投影在经度 0/1 处的接缝：把两侧边缘向同一个值收敛，避免出现硬线 */
function fixSeam (canvas, band = 10) {
  const w = canvas.width
  const h = canvas.height
  if (w < band * 6) return
  const ctx = canvas.getContext('2d')
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let k = 0; k < band; k++) {
      const a = 0.9 * (1 - k / (band - 1))
      const iL = (row + k) * 4
      const iR = (row + w - 1 - k) * 4
      for (let c = 0; c < 3; c++) {
        const m = (d[iL + c] + d[iR + c]) * 0.5
        d[iL + c] = d[iL + c] * (1 - a) + m * a
        d[iR + c] = d[iR + c] * (1 - a) + m * a
      }
    }
  }
  ctx.putImageData(img, 0, 0)
}

/**
 * 等距柱状贴图的极区清洗：
 * 球面 UV 在极点处把整行像素挤成一个点，只要那一行有噪声、色块或色差，
 * 到球上就会变成一块「方斑」（用户看到的方块黑贴图就是这么来的）。
 * 这里把靠近两极的若干行，按权重向该行平均值收敛 —— 最后极点是一个干净的单色冠。
 */
function polishPoles (canvas, rowsFrac = 0.075) {
  const w = canvas.width
  const h = canvas.height
  if (w < 16 || h < 16) return
  const ctx = canvas.getContext('2d')
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const edge = Math.max(2, Math.round(h * rowsFrac))
  for (let side = 0; side < 2; side++) {
    for (let k = 0; k < edge; k++) {
      const y = side === 0 ? k : h - 1 - k
      // 极点行完全拉平，往下逐渐减弱
      const t = 1 - k / edge
      const amp = Math.pow(t, 1.5) * 0.96
      const base = y * w * 4
      let r = 0, g = 0, b = 0, a = 0
      for (let x = 0; x < w; x++) {
        const i = base + x * 4
        r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3]
      }
      const inv = 1 / w
      r *= inv; g *= inv; b *= inv; a *= inv
      for (let x = 0; x < w; x++) {
        const i = base + x * 4
        d[i] = d[i] + (r - d[i]) * amp
        d[i + 1] = d[i + 1] + (g - d[i + 1]) * amp
        d[i + 2] = d[i + 2] + (b - d[i + 2]) * amp
        d[i + 3] = d[i + 3] + (a - d[i + 3]) * amp
      }
    }
  }
  ctx.putImageData(img, 0, 0)
}

function toTexture (canvas, { srgb = true, repeat = true, mips = true, seam = true, polar = false } = {}) {
  if (polar) polishPoles(canvas)
  if (seam) fixSeam(canvas)
  const t = new THREE.CanvasTexture(canvas)
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping
    t.wrapT = THREE.ClampToEdgeWrapping
  }
  t.generateMipmaps = mips
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
  t.anisotropy = 8
  return t
}

/** 逐像素生成彩色图 */
function buildColor (w, h, fn) {
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const d = img.data
  const out = [0, 0, 0]
  let i = 0
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      fn(u, v, out)
      d[i++] = out[0]
      d[i++] = out[1]
      d[i++] = out[2]
      d[i++] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return { canvas, ctx }
}

/** 逐像素生成带 alpha 的图（云层） */
function buildAlpha (w, h, fn) {
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const d = img.data
  let i = 0
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      const a = clamp01(fn(u, v))
      d[i++] = 255
      d[i++] = 255
      d[i++] = 255
      d[i++] = a * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return { canvas, ctx }
}

/** 由高度场生成法线贴图（y 翻转以匹配球面 UV） */
function normalMapFromHeight (height, w, h, strength = 2.4) {
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const d = img.data
  const sx = strength * (h / w)   // 经度方向拉长，横向梯度打折
  const sy = strength
  let i = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xl = height[y * w + ((x - 1 + w) % w)]
      const xr = height[y * w + ((x + 1) % w)]
      const yu = height[((y - 1 + h) % h) * w + x]
      const yd = height[((y + 1) % h) * w + x]
      const dx = (xr - xl) * sx
      const dy = (yd - yu) * sy
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      d[i++] = (-dx * inv * 0.5 + 0.5) * 255
      d[i++] = (dy * inv * 0.5 + 0.5) * 255
      d[i++] = (inv * 0.5 + 0.5) * 255
      d[i++] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

// ───────────────────────────── 地球 ─────────────────────────────

const OCEAN_DEEP = [3, 12, 34]
const OCEAN_MID = [7, 36, 78]
const OCEAN_SHALLOW = [17, 78, 108]
const COAST = [42, 118, 122]
const DESERT = [196, 166, 112]
const SAVANNA = [138, 138, 78]
const FOREST = [34, 78, 44]
const TAIGA = [28, 58, 48]
const TUNDRA = [104, 110, 96]
const ROCKC = [122, 114, 104]
const SNOW = [236, 242, 248]

function makeEarth () {
  const w = 1024
  const h = 512
  const WL = 0.575                     // 海平面
  const height = new Float32Array(w * h)
  const landMask = new Float32Array(w * h)
  const iceMask = new Float32Array(w * h)
  const moist = new Float32Array(w * h)

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    const lat = Math.abs(v - 0.5) * 2
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      const idx = y * w + x
      // 域扭曲，让大陆边缘不规则
      const wx = fbm(u * 4, v * 4, 3) - 0.5
      const wy = fbm(u * 4 + 91.3, v * 4 + 17.1, 3) - 0.5
      const detail = fbm(u * 8 + wx * 1.8, v * 8 + wy * 1.8, 6)
      const cont = fbm(u * 2 + 31.7, v * 2 + 5.3, 3)
      // 大陆集中在中纬度，两极偏海（旧版 0.07 太弱，极区整片被当成陆地，
      // 苔原色铺满一整个纬度带，到球极上就是一块灰黑方斑）
      const polarSea = smoothstep(0.46, 1.0, lat) * 0.21
      let e = detail * 0.62 + cont * 0.48 - polarSea
      if (e > WL) {
        // 陆地：叠加山脉
        const ridge = ridged(u * 9 + 3.1, v * 9 + 8.7, 4)
        e += ridge * smoothstep(WL, WL + 0.15, e) * 0.18
      }
      height[idx] = e
      landMask[idx] = e > WL ? 1 : 0
      const iceEdge = 0.775 - fbm(u * 6 + 12.5, v * 6 + 3.3, 3) * 0.055
      iceMask[idx] = smoothstep(iceEdge, iceEdge + 0.05, lat)
      moist[idx] = fbm(u * 5 + 61.2, v * 5 + 22.9, 4)
    }
  }

  const { canvas, ctx } = buildColor(w, h, (u, v, out) => {
    const x = Math.min(w - 1, (u * w) | 0)
    const y = Math.min(h - 1, (v * h) | 0)
    const idx = y * w + x
    const lat = Math.abs(v - 0.5) * 2
    const e = height[idx]
    if (e > WL) {
      // 陆地：按纬度 + 湿度分带。
      // 这里必须用连续权重 —— 原来的 if (lat > 0.70) 硬切换会在球面上拉出一条
      // 笔直的横线，转到球极就成了一大块边缘锋利的色斑。
      const m = moist[idx]
      const alt = smoothstep(WL + 0.16, WL + 0.46, e)
      const wDesert = smoothstep(0.30, 0.17, lat)
      const wTundra = smoothstep(0.60, 0.80, lat)
      const wTemp = Math.max(0, 1 - wDesert - wTundra)

      // 温带：草原 → 森林 → 针叶林
      const cr = [0, 0, 0]
      mixRGB(cr, SAVANNA, FOREST, smoothstep(0.30, 0.56, m))
      mixRGB(cr, cr, TAIGA, smoothstep(0.44, 0.72, lat) * 0.9)
      // 副热带沙漠：湿度低的地方更黄
      const cd = [0, 0, 0]
      mixRGB(cd, SAVANNA, DESERT, smoothstep(0.48, 0.26, m))
      // 苔原 / 裸岩
      const ct = [0, 0, 0]
      mixRGB(ct, TUNDRA, ROCKC, m)

      for (let c = 0; c < 3; c++) {
        out[c] = cr[c] * wTemp + cd[c] * wDesert + ct[c] * wTundra
      }
      // 赤道雨林加深
      if (lat < 0.14 && m > 0.45) mixRGB(out, out, [24, 62, 34], 0.55)
      if (alt > 0.42) {
        const t = smoothstep(0.42, 0.96, alt)
        mixRGB(out, out, ROCKC, t * 0.55)
        if (alt > 0.80 && lat > 0.20) mixRGB(out, out, SNOW, smoothstep(0.80, 1.0, alt) * 0.9)
      }
      // 海岸带
      const shelf = smoothstep(WL, WL + 0.014, e)
      mixRGB(out, out, COAST, (1 - shelf) * 0.8)
    } else {
      const depth = smoothstep(0.26, WL, e)
      mixRGB(out, OCEAN_DEEP, OCEAN_MID, depth)
      const shallow = smoothstep(0.53, WL, e)
      mixRGB(out, out, OCEAN_SHALLOW, shallow * 0.95)
    }
    if (iceMask[idx] > 0.01) {
      mixRGB(out, out, SNOW, iceMask[idx] * 0.94)
    }
    // 极区轻微压暗，增加体积感
    const limb = smoothstep(0.9, 1.0, lat) * 0.1
    out[0] *= 1 - limb
    out[1] *= 1 - limb
    out[2] *= 1 - limb
  })

  // 云层（768×384，近距离细节交给 shader 的噪声侵蚀）
  const cw = 768
  const ch = 384
  const clouds = buildAlpha(cw, ch, (u, v) => {
    const wx = fbm(u * 3 + 41.7, v * 3 + 7.7, 3) - 0.5
    const wy = fbm(u * 3 + 71.3, v * 3 + 27.1, 3) - 0.5
    const n = fbm(u * 16 + wx * 2.2, v * 16 + wy * 2.2, 6)
    const fine = fbm(u * 44 + 3.3, v * 44 + 9.9, 4)
    // 赤道辐合带 + 中纬度风暴带
    const band = 0.62 + 0.38 * Math.abs(Math.sin((v - 0.5) * Math.PI * 3.1))
    const swirl = 0.5 + 0.5 * Math.sin(u * TAU * 3 + n * 9)
    const a = smoothstep(0.53, 0.78, n * 0.92 + fine * 0.20) * (0.74 + 0.26 * swirl) * (0.75 + 0.25 * band)
    // 极地稀薄云
    const polar = smoothstep(0.86, 1.0, Math.abs(v - 0.5) * 2)
    return a * (1 - polar * 0.55)
  })

  // 夜面城市灯光：只出现在陆地（半分辨率足够，模糊后当光斑用）
  const nw = w >> 1
  const nh = h >> 1
  const nightCanvas = makeCanvas(nw, nh)
  const nctx = nightCanvas.getContext('2d')
  const nimg = nctx.createImageData(nw, nh)
  const nd = nimg.data
  let i = 0
  for (let y = 0; y < nh; y++) {
    const v = (y + 0.5) / nh
    for (let x = 0; x < nw; x++) {
      const u = (x + 0.5) / nw
      const idx = Math.min(h - 1, y * 2) * w + Math.min(w - 1, x * 2)
      let r = 0
      let g = 0
      let b = 0
      if (landMask[idx] > 0.5 && iceMask[idx] < 0.5 && v > 0.16 && v < 0.84) {
        const pop = fbm(u * 34 + 5.5, v * 34 + 13.2, 4)
        const coast = 1 - smoothstep(WL, WL + 0.05, height[idx])   // 沿海更亮
        const pl = smoothstep(0.60, 0.80, pop + coast * 0.06)
        if (pl > 0) {
          const warm = 0.7 + 0.3 * noise2(u * 220, v * 220)
          r = 255 * pl * warm
          g = 206 * pl * warm
          b = 138 * pl * (0.55 + 0.4 * warm)
        }
      }
      nd[i++] = r
      nd[i++] = g
      nd[i++] = b
      nd[i++] = 255
    }
  }
  nctx.putImageData(nimg, 0, 0)
  // 轻微模糊，让城市连成光斑而不是噪点
  const nightBlur = makeCanvas(nw, nh)
  const nbctx = nightBlur.getContext('2d')
  nbctx.filter = 'blur(0.8px)'
  nbctx.drawImage(nightCanvas, 0, 0)

  // 海洋镜面遮罩
  const specCanvas = makeCanvas(w, h)
  const sctx = specCanvas.getContext('2d')
  const simg = sctx.createImageData(w, h)
  const sd = simg.data
  i = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x
      const e = height[idx]
      let s = 0
      if (e <= WL) s = smoothstep(0.26, WL, e) * 0.85 + 0.15
      else s = 0.04
      if (iceMask[idx] > 0.4) s = Math.max(s, 0.42)
      const val = s * 255
      sd[i++] = val
      sd[i++] = val
      sd[i++] = val
      sd[i++] = 255
    }
  }
  sctx.putImageData(simg, 0, 0)

  return {
    map: toTexture(canvas, { polar: true }),
    clouds: toTexture(clouds.canvas, { polar: true }),
    night: toTexture(nightBlur),
    spec: toTexture(specCanvas, { srgb: false }),
    normal: toTexture(normalMapFromHeight(height, w, h, 46), { srgb: false, polar: true }),
    res: [w, h]
  }
}

// ───────────────────────────── 岩质行星 ─────────────────────────────

function makeRocky ({
  w = 512, h = 256,
  base = [128, 120, 112], dark = [86, 80, 74], light = [176, 170, 158],
  craters = 90, craterSize = 26, caps = 0, capColor = [232, 236, 240],
  ridges = 0.35, tintNoise = 1
}) {
  const height = new Float32Array(w * h)
  const { canvas, ctx } = buildColor(w, h, (u, v, out) => {
    const wx = fbm(u * 3 + 13.1, v * 3 + 5.7, 3) - 0.5
    const wy = fbm(u * 3 + 47.3, v * 3 + 29.1, 3) - 0.5
    const n = fbm(u * 9 + wx * 0.7, v * 9 + wy * 0.7, 6)
    const r = ridged(u * 19 + 2.3, v * 19 + 9.9, 3)
    const lat = Math.abs(v - 0.5) * 2

    let t = smoothstep(0.34, 0.7, n)
    mixRGB(out, dark, base, t)
    const hi = smoothstep(0.55, 0.85, n * 0.85 + r * 0.25)
    mixRGB(out, out, light, hi * 0.5 * tintNoise)
    const low = smoothstep(0.42, 0.24, n)
    mixRGB(out, out, dark, low * 0.6)

    // 极冠
    if (caps > 0) {
      const edge = 1 - caps + (fbm(u * 8, v * 8, 3) - 0.5) * 0.08
      const ice = smoothstep(edge, edge + 0.03, lat)
      mixRGB(out, out, capColor, ice * 0.95)
    }
  })

  // 高度场（用于法线）
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      height[y * w + x] = fbm(u * 22 + 3.7, v * 22 + 1.1, 5) * 0.68 + ridged(u * 66, v * 66, 2) * ridges * 0.5
    }
  }

  // 撞击坑
  return { canvas, ctx, height, w, h }
}

function drawCraters (ctx, w, h, count, maxSize, seed = 1) {
  let s = seed * 7919
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let i = 0; i < count; i++) {
    const x = rnd() * w
    const y = h * 0.08 + rnd() * h * 0.84
    const r = (0.10 + Math.pow(rnd(), 2.2) * 0.90) * maxSize * (0.55 + Math.abs(Math.sin(y / h * Math.PI)))
    // 经度方向重复绘制三份，避免接缝处被切断
    for (const ox of [-w, 0, w]) {
      const g = ctx.createRadialGradient(x + ox, y, r * 0.05, x + ox, y, r)
      g.addColorStop(0, 'rgba(0,0,0,0.20)')
      g.addColorStop(0.62, 'rgba(0,0,0,0.10)')
      g.addColorStop(0.80, 'rgba(255,255,255,0.10)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x + ox, y, r, 0, TAU)
      ctx.fill()
    }
    // 亮纹（水星/月球射线）
    if (rnd() > 0.9) {
      ctx.strokeStyle = `rgba(255,255,255,${0.04 + rnd() * 0.05})`
      ctx.lineWidth = 0.5 + rnd() * 0.9
      for (const ox of [-w, 0, w]) {
        ctx.beginPath()
        ctx.moveTo(x + ox, y)
        const a = rnd() * TAU
        ctx.lineTo(x + ox + Math.cos(a) * r * 6, y + Math.sin(a) * r * 3)
        ctx.stroke()
      }
    }
  }
}

function buildRocky (opts) {
  const built = makeRocky(opts)
  drawCraters(built.ctx, built.w, built.h, opts.craters ?? 90, opts.craterSize ?? 26, opts.seed ?? 3)
  return {
    map: toTexture(built.canvas, { polar: true }),
    normal: toTexture(normalMapFromHeight(built.height, built.w, built.h, 22), { srgb: false, polar: true }),
    res: [built.w, built.h]
  }
}

function makeMars () {
  const w = 768
  const h = 384
  const height = new Float32Array(w * h)
  const { canvas, ctx } = buildColor(w, h, (u, v, out) => {
    const wx = fbm(u * 3 + 21.1, v * 3 + 8.7, 3) - 0.5
    const wy = fbm(u * 3 + 55.3, v * 3 + 31.1, 3) - 0.5
    const n = fbm(u * 5 + wx * 1.0, v * 5 + wy * 1.0, 5)
    const lat = Math.abs(v - 0.5) * 2
    const rust = [196, 128, 92]
    const dark = [150, 98, 74]
    const dust = [226, 176, 138]
    mixRGB(out, dark, rust, smoothstep(0.18, 0.82, n))
    mixRGB(out, out, dust, smoothstep(0.52, 0.92, n) * 0.55)
    // 暗色玄武岩区（大瑟提斯）
    const basalt = smoothstep(0.56, 0.72, fbm(u * 2 + 77.1, v * 2 + 41.3, 3))
    mixRGB(out, out, [104, 70, 58], basalt * 0.55)
    // 水手谷
    for (const [cu, cv, len, wid] of [[0.36, 0.60, 0.14, 0.012], [0.36, 0.58, 0.10, 0.008]]) {
      const du = Math.abs(((u - cu + 1.5) % 1) - 0.5)
      const dv = Math.abs(v - cv)
      const canyon = smoothstep(len, len * 0.2, du) * smoothstep(wid * 3, 0, dv)
      mixRGB(out, out, [92, 50, 38], canyon * 0.85)
    }
    // 极冠
    const edge = 0.88 - fbm(u * 7, v * 7, 3) * 0.06
    const ice = smoothstep(edge, edge + 0.03, lat)
    mixRGB(out, out, [238, 240, 244], ice)
  })
  // 高度场 + 撞击坑
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      height[y * w + x] = fbm(u * 9 + 5.3, v * 9 + 2.9, 5) * 0.78 + ridged(u * 26, v * 26, 2) * 0.12
    }
  }
  drawCraters(ctx, w, h, 320, 9, 11)
  return {
    map: toTexture(canvas, { polar: true }),
    normal: toTexture(normalMapFromHeight(height, w, h, 9), { srgb: false, polar: true }),
    res: [w, h]
  }
}

function makeVenus () {
  const w = 768
  const h = 384
  const { canvas } = buildColor(w, h, (u, v, out) => {
    // 强纬向拉伸的硫酸云
    const warp = fbm(u * 3 + 11.3, v * 6 + 3.7, 4) - 0.5
    const n = fbm(u * 5 + warp * 2.5, v * 13, 6)
    const fine = fbm(u * 10 + warp * 4, v * 26, 4)
    const cream = [228, 202, 150]
    const ochre = [186, 146, 84]
    const pale = [242, 224, 180]
    let t = smoothstep(0.32, 0.72, n * 0.75 + fine * 0.35)
    mixRGB(out, ochre, cream, t)
    mixRGB(out, out, pale, smoothstep(0.66, 0.95, n) * 0.45)
    // 极区略暗
    const lat = Math.abs(v - 0.5) * 2
    const dim = smoothstep(0.72, 1.0, lat) * 0.14
    out[0] *= 1 - dim
    out[1] *= 1 - dim
    out[2] *= 1 - dim
  })
  return { map: toTexture(canvas, { polar: true }), res: [w, h] }
}

// ───────────────────────────── 气态巨行星 ─────────────────────────────

function makeGas ({
  w = 1536, h = 768,
  palette = [[236, 226, 206], [192, 160, 122], [224, 208, 184], [154, 112, 82], [208, 172, 132]],
  bandFreq = 9, turbulence = 0.55, spot = null, shear = 0.022, ovals = 8, seed = 1
}) {
  // 小白卵 / 棕卵：气态巨星带纹里那些"气泡"状涡旋，让表面不再是几条横杠
  const rnd = mulberry32(seed * 977 + 13)
  const bubbles = []
  for (let i = 0; i < ovals; i++) {
    bubbles.push({
      u: rnd(),
      v: 0.18 + rnd() * 0.64,
      ru: 0.012 + rnd() * 0.022,
      rv: 0.006 + rnd() * 0.012,
      light: rnd() > 0.35
    })
  }

  const { canvas } = buildColor(w, h, (u, v, out) => {
    // 纬向剪切：赤道与高纬风速不同，同一条带纹沿经度被拉成细丝
    const shearU = (fbm(v * 7.0, 3.1, 3) - 0.5) * shear
      + (fbm(v * 23.0, 11.7, 3) - 0.5) * shear * 0.35
    const uu = u + shearU

    // 纬向湍流把带纹拧弯
    const warp = (fbm(uu * 5 + 7.3, v * 6 + 2.1, 5) - 0.5) * 0.062 * turbulence
    const fine = (fbm(uu * 13 + 13.1, v * 34 + 9.3, 4) - 0.5) * 0.016 * turbulence
    const lat = v + warp + fine

    // 多层正弦 → 带纹（再补两层高频，近看才有层层叠叠的细节）
    let b = Math.sin(lat * Math.PI * bandFreq * 2)
    b += Math.sin(lat * Math.PI * bandFreq * 5.3 + 1.7) * 0.42
    b += Math.sin(lat * Math.PI * bandFreq * 11.7 + 4.2) * 0.18
    b += Math.sin(lat * Math.PI * bandFreq * 23.9 + 0.6) * 0.07
    b = b / 1.66
    // 涡旋把带纹的边界揉开：带与带之间不是硬切换，而是互相卷进去
    const eddy = fbm(uu * 16 + lat * 9.0, v * 46, 4) - 0.5
    b += eddy * 0.30 * turbulence
    let t = clamp01(b * 0.5 + 0.5)
    t = Math.pow(t, 0.85)

    // 调色板插值
    const seg = t * (palette.length - 1)
    const i0 = Math.min(palette.length - 2, Math.floor(seg))
    const f = seg - i0
    mixRGB(out, palette[i0], palette[i0 + 1], f)

    // 细密条纹（经向拉长，像真实的带状流）
    const streak = (fbm(uu * 34 + 3.1, v * 120, 3) - 0.5) * 0.17
    out[0] *= 1 + streak
    out[1] *= 1 + streak
    out[2] *= 1 + streak

    // 白卵 / 棕卵涡旋
    for (const o of bubbles) {
      const du = ((u - o.u + 1.5) % 1) - 0.5
      const dv = v - o.v
      const d = Math.hypot(du / o.ru, dv / o.rv)
      if (d < 1.4) {
        const k = smoothstep(1.4, 0.15, d)
        const g = (o.light ? 26 : -22) * k
        const swirl = 0.75 + 0.35 * Math.sin(Math.atan2(dv, du) * 2.0 + d * 9.0)
        out[0] = Math.max(0, Math.min(255, out[0] + g * swirl))
        out[1] = Math.max(0, Math.min(255, out[1] + g * 0.94 * swirl))
        out[2] = Math.max(0, Math.min(255, out[2] + g * 0.86 * swirl))
      }
    }

    // 风暴斑
    if (spot) {
      const du = ((u - spot.u + 1.5) % 1) - 0.5
      const dv = v - spot.v
      const d = Math.hypot(du / spot.ru, dv / spot.rv)
      if (d < 1.35) {
        const k = smoothstep(1.35, 0.22, d)
        const swirl = 0.5 + 0.5 * Math.sin(Math.atan2(dv, du) * 3 + d * 12)
        // 眼壁：中心更暗更饱和，边缘拉出弧状云带
        const c = [
          spot.color[0] * (0.72 + 0.46 * swirl),
          spot.color[1] * (0.70 + 0.46 * swirl),
          spot.color[2] * (0.68 + 0.46 * swirl)
        ]
        mixRGB(out, out, c, k)
      }
    }

    // 极区压暗（大气路径更长）
    const polar = smoothstep(0.68, 1.0, Math.abs(v - 0.5) * 2)
    out[0] *= 1 - polar * 0.22
    out[1] *= 1 - polar * 0.20
    out[2] *= 1 - polar * 0.16
  })
  return { map: toTexture(canvas, { polar: true }), res: [w, h] }
}

function makeIceGiant ({ w = 512, h = 256, palette, bandFreq = 5, spot = null, streak = [214, 232, 250] }) {
  const { canvas } = buildColor(w, h, (u, v, out) => {
    const warp = (fbm(u * 3 + 5.1, v * 4 + 1.3, 4) - 0.5) * 0.05
    const lat = v + warp
    let b = Math.sin(lat * Math.PI * bandFreq * 2) + Math.sin(lat * Math.PI * bandFreq * 4.7 + 2.1) * 0.35
    const t = clamp01(b * 0.5 + 0.5)
    const seg = t * (palette.length - 1)
    const i0 = Math.min(palette.length - 2, Math.floor(seg))
    mixRGB(out, palette[i0], palette[i0 + 1], seg - i0)

    // 高层卷云
    const cl = smoothstep(0.62, 0.78, fbm(u * 9 + 31.7, v * 22 + 7.9, 5))
    mixRGB(out, out, streak, cl * 0.5)

    if (spot) {
      const du = ((u - spot.u + 1.5) % 1) - 0.5
      const dv = v - spot.v
      const d = Math.hypot(du / spot.ru, dv / spot.rv)
      if (d < 1) mixRGB(out, out, spot.color, smoothstep(1, 0.2, d) * 0.85)
    }
    const polar = smoothstep(0.7, 1.0, Math.abs(v - 0.5) * 2)
    out[0] *= 1 - polar * 0.18
    out[1] *= 1 - polar * 0.14
    out[2] *= 1 - polar * 0.08
  })
  return { map: toTexture(canvas, { polar: true }), res: [w, h] }
}

// ───────────────────────────── 土星环 ─────────────────────────────

function makeRingTexture () {
  const w = 2048
  const h = 4
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const d = img.data

  // 环剖面：r 归一化半径 / a 光学厚度 / c 基色 / kind 成分（0 尘埃 → 1 纯水冰）。
  // 用"表 + 平滑插值"，不再用分段 if —— 分段会在每个分界上留下一圈硬边，
  // 近看就是一环套一环的梯田。表里的点同时给出 C 环、B 环、卡西尼缝、
  // 恩克缝这些真实结构，插值之后过渡是连续的。
  const tab = [
    { r: 0.000, a: 0.050, c: [150, 142, 132], kind: 0.00 },
    { r: 0.060, a: 0.075, c: [176, 168, 156], kind: 0.00 },  // C 环：尘埃
    { r: 0.140, a: 0.230, c: [202, 195, 184], kind: 0.20 },
    { r: 0.240, a: 0.440, c: [216, 208, 198], kind: 0.40 },
    { r: 0.400, a: 0.830, c: [240, 243, 250], kind: 0.88 },  // B 环：水冰
    { r: 0.520, a: 0.965, c: [249, 251, 255], kind: 1.00 },
    { r: 0.560, a: 0.885, c: [244, 246, 252], kind: 1.00 },
    { r: 0.600, a: 0.040, c: [ 98,  94,  90], kind: 0.10 },  // 卡西尼缝
    { r: 0.645, a: 0.520, c: [218, 212, 200], kind: 0.55 },
    { r: 0.740, a: 0.705, c: [230, 222, 208], kind: 0.62 },  // A 环：冰岩混合
    { r: 0.838, a: 0.340, c: [220, 212, 198], kind: 0.50 },
    { r: 0.852, a: 0.055, c: [108, 102,  96], kind: 0.15 },  // 恩克缝
    { r: 0.872, a: 0.300, c: [218, 210, 196], kind: 0.45 },
    { r: 0.940, a: 0.180, c: [202, 192, 178], kind: 0.25 },
    { r: 1.000, a: 0.008, c: [186, 176, 164], kind: 0.10 }   // F 环细尘
  ]
  const profile = (r) => {
    for (let k = 0; k < tab.length - 1; k++) {
      const p0 = tab[k]
      const p1 = tab[k + 1]
      if (r <= p1.r || k === tab.length - 2) {
        const t = smoothstep(p0.r, p1.r, r)
        return {
          a: mix(p0.a, p1.a, t),
          kind: mix(p0.kind, p1.kind, t),
          c: [mix(p0.c[0], p1.c[0], t), mix(p0.c[1], p1.c[1], t), mix(p0.c[2], p1.c[2], t)]
        }
      }
    }
    return { a: 0, kind: 0.5, c: [200, 200, 200] }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = x / (w - 1)
      const s = profile(r)

      // 起伏噪声的频率必须留在可采样范围内：2048 个纹素下，每周期少于约 4 个
      // 纹素的噪声烘出来就是阶梯状色块（之前 r*5200 那条就是这么糊的）。
      // 超过这个频率的细节交给 RING_FRAG 里逐像素算。
      const n = noise2(r * 150, 0.5) * 0.55 + noise2(r * 520, 3.5) * 0.45
      let a = s.a * (0.62 + n * 0.76)
      a *= 0.90 + noise2(r * 980, 11.3) * 0.20
      a *= smoothstep(0.0, 0.010, r) * (1.0 - smoothstep(0.985, 1.0, r))

      // 冰 / 岩 / 尘的混合：同一环带内也有斑块，冰亮、尘暗
      const grain = noise2(r * 760, 7.7)
      const dusty = 1.0 - s.kind
      const icy = s.kind * clamp01(grain * 1.5 - 0.15)
      const col = [
        s.c[0] * (0.90 + grain * 0.16) * (0.80 + icy * 0.26) + 18 * dusty,
        s.c[1] * (0.90 + grain * 0.16) * (0.82 + icy * 0.22) + 14 * dusty,
        s.c[2] * (0.90 + grain * 0.16) * (0.86 + icy * 0.16)
      ]
      const i = (y * w + x) * 4
      d[i] = col[0]
      d[i + 1] = col[1]
      d[i + 2] = col[2]
      d[i + 3] = clamp01(a) * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  // 环的细节全在半径方向上（一条 2048 点的细剖面），没有 mipmap 时远处必然摩尔纹
  return toTexture(canvas, { repeat: false, mips: true })
}

// ───────────────────────────── 星云背景 ─────────────────────────────

function makeNebulaTexture (size = 512) {
  const canvas = makeCanvas(size, size)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(size, size)
  const d = img.data
  let i = 0
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size
      const dx = u - 0.5
      const dy = v - 0.5
      const r = Math.hypot(dx, dy) * 2
      const fall = Math.pow(clamp01(1 - r), 2.4)
      const n = fbm(u * 6 + 3.7, v * 6 + 9.1, 6)
      const n2 = fbm(u * 14 + 21.3, v * 14 + 5.1, 4)
      const a = clamp01((n * 0.75 + n2 * 0.45 - 0.35) * 1.7) * fall
      d[i++] = 255
      d[i++] = 255
      d[i++] = 255
      d[i++] = a * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return toTexture(canvas, { repeat: false, mips: true })
}

// ───────────────────────────── 汇总（带缓存） ─────────────────────────────

let cache = null
let nebulaCache = null

/** 星云贴图单独缓存：背景层只用到这一张，不必等行星全部生成 */
export function nebulaTexture () {
  if (!nebulaCache) nebulaCache = makeNebulaTexture()
  return nebulaCache
}

export function planetTextureSet () {
  if (cache) return cache
  cache = {
    earth: makeEarth(),
    mercury: buildRocky({
      w: 768, h: 384,
      base: [158, 150, 140], dark: [104, 98, 92], light: [206, 200, 188],
      craters: 620, craterSize: 11, seed: 5, ridges: 0.35
    }),
    venus: makeVenus(),
    mars: makeMars(),
    jupiter: makeGas({
      w: 1536, h: 768, seed: 3, shear: 0.030, ovals: 10,
      palette: [[242, 234, 216], [186, 146, 104], [234, 218, 192], [138, 94, 66], [216, 176, 128], [170, 124, 88]],
      bandFreq: 9, turbulence: 1.0,
      spot: { u: 0.63, v: 0.635, ru: 0.075, rv: 0.040, color: [196, 92, 62] }
    }),
    saturn: makeGas({
      w: 1280, h: 640, seed: 8, shear: 0.014, ovals: 5,
      palette: [[246, 236, 208], [216, 194, 152], [252, 244, 220], [198, 170, 128], [236, 220, 186]],
      bandFreq: 7, turbulence: 0.45
    }),
    uranus: makeIceGiant({
      palette: [[128, 208, 222], [108, 194, 214], [146, 220, 230], [96, 180, 204]],
      bandFreq: 3.5, streak: [214, 242, 248]
    }),
    neptune: makeIceGiant({
      palette: [[44, 74, 176], [58, 96, 204], [36, 60, 148], [72, 116, 214]],
      bandFreq: 4.2, streak: [208, 226, 250],
      spot: { u: 0.42, v: 0.62, ru: 0.05, rv: 0.028, color: [22, 34, 96] }
    }),
    moon: buildRocky({
      w: 512, h: 256,
      base: [150, 146, 140], dark: [96, 94, 90], light: [200, 198, 190],
      craters: 460, craterSize: 8, seed: 9, ridges: 0.30
    }),
    ring: makeRingTexture(),
    nebula: nebulaTexture()
  }
  return cache
}