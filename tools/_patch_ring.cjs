const fs = require('fs')
const p = 'src/game/PlanetTextures.js'
let s = fs.readFileSync(p, 'utf8')
const start = s.indexOf('function makeRingTexture () {')
const end = s.indexOf('// ───────────────────────────── 星云背景')
if (start < 0 || end < 0) throw new Error('anchor not found')
const repl = `function makeRingTexture () {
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

`
s = s.slice(0, start) + repl + s.slice(end)
fs.writeFileSync(p, s, 'utf8')
console.log('ok')
