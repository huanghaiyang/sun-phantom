import * as THREE from 'three'

/**
 * 解析式光晕贴图（half-float）。
 *
 * 之前所有光斑/日冕/行星外晕都是 canvas 2D 渐变贴到 8-bit sRGB 纹理上：
 * 一层淡到 0.02 的辉光在 8-bit 里只剩 5 个台阶（0.02×255≈5），
 * 叠在深空背景上就是一圈一圈的同心色阶 —— 屏幕上看到的是"光晕斑块"，
 * 不是平滑的光。加性混合还会把台阶之间的差放大一遍。
 *
 * 这里改成在 JS 里逐像素算解析剖面，写进 RGBA16F（half float）：
 *   · 16 位半浮点有 10 位尾数，暗部 0.02 附近仍有 ~1e-4 的分辨率，色阶消失；
 *   · 剖面的外沿强制在 r→1 之前收到 0，四边形边缘永远不会亮出一条方边；
 *   · 线性过滤由 WebGL2 对 half-float 原生支持，不需要额外扩展。
 */

// Float32 → 半精度（IEEE 754 binary16）位模式
function f32ToF16 (val) {
  const f32 = new Float32Array(1)
  const i32 = new Int32Array(f32.buffer)
  f32[0] = val
  const x = i32[0]
  let bits = (x >> 16) & 0x8000
  let m = (x >> 12) & 0x07ff
  const e = (x >> 23) & 0xff
  if (e < 103) return bits
  if (e > 142) {
    bits |= 0x7c00
    bits |= (e === 255 ? 0 : 1) && (x & 0x007fffff)
    return bits
  }
  if (e < 113) {
    m |= 0x0800
    bits |= (m >> (114 - e)) + ((m >> (113 - e)) & 1)
    return bits
  }
  bits |= ((e - 112) << 10) | (m >> 1)
  bits += m & 1
  return bits
}

/**
 * @param {(r:number)=>number} profile  半径 0..1 上的不透明度剖面
 * @param {number} size                 贴图边长（2 的幂最好）
 * @param {[number,number,number]} tint 线性空间基色
 */
export function radialProfileTexture (profile, size = 256, tint = [1, 1, 1]) {
  const data = new Uint16Array(size * size * 4)
  let maxA = 1e-6
  const tmp = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    const dy = ((y + 0.5) / size) * 2 - 1
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size) * 2 - 1
      // 方形贴图的四角 r 会超过 1：一律按 0 处理，不会出现方角
      const r = Math.hypot(dx, dy)
      const a = r >= 1 ? 0 : Math.max(0, profile(r))
      tmp[y * size + x] = a
      if (a > maxA) maxA = a
    }
  }
  const norm = maxA > 1 ? 1 / maxA : 1
  for (let i = 0; i < tmp.length; i++) {
    const a = tmp[i] * norm
    const o = i * 4
    data[o] = f32ToF16(tint[0])
    data[o + 1] = f32ToF16(tint[1])
    data[o + 2] = f32ToF16(tint[2])
    data[o + 3] = f32ToF16(Math.min(1, a))
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.colorSpace = THREE.LinearSRGBColorSpace
  tex.needsUpdate = true
  return tex
}

// 恒星光斑：核心极亮、中段 1/r² 衰减、外圈拖着一点点冷光
export function starGlowProfile (r) {
  if (r >= 1) return 0
  const core = Math.exp(-r * 26) * 1.0
  const halo = Math.exp(-r * 7.2) * 0.30
  const wide = Math.exp(-r * 3.1) * 0.075
  // 最外 12% 平滑收到 0，避免贴图边界一刀切
  const edge = r < 0.88 ? 1 : 1 - (r - 0.88) / 0.12
  return (core + halo + wide) * edge * edge
}

// 行星外晕：内沿紧贴球轮廓（0.769R），向外 0.17R 收干净
export function limbGlowProfile (r) {
  const edge = 0.769
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const inner = smooth(edge - 0.006, edge + 0.012, r)
  const outer = 1 - smooth(edge + 0.02, edge + 0.17, r)
  return Math.pow(inner * outer, 1.15) * 0.78
}


// 太阳外晕：中心挖空（避免把日面糊成白饼），0.185R 处最亮，向外指数衰减
export function sunHaloProfile (r) {
  if (r <= 0.13) return 0
  const t = Math.min(1, Math.max(0, (r - 0.13) / 0.055))
  const rise = t * t * (3 - 2 * t)
  const fall = Math.exp(-(r - 0.185) * 3.6)
  const edge = r < 0.9 ? 1 : 1 - (r - 0.9) / 0.1
  return rise * fall * 0.26 * edge
}

let _sun = null
export function sunHaloTexture () {
  if (!_sun) _sun = radialProfileTexture(sunHaloProfile, 512, [1, 0.84, 0.62])
  return _sun
}

let _star = null
let _limb = null
export function starGlowTexture () {
  if (!_star) _star = radialProfileTexture(starGlowProfile, 256)
  return _star
}
export function limbGlowTexture () {
  if (!_limb) _limb = radialProfileTexture(limbGlowProfile, 256)
  return _limb
}