/**
 * CPU 版 simplex 噪声 —— shaders/noise.glsl.js 里 Ashima 3D simplex 的逐行移植。
 *
 * 为什么必须"逐行一致"：行星地表是纯 shader 曲面位移，飞船却要在 CPU 里知道
 * 自己离地面多高。两套噪声只要差一点点，着陆时就会悬空或陷进山里。
 * 移植的关键在于 permute 那一串整数运算：
 *   mod289((x*34+1)*x) 的中间值最大约 2.84e6，远小于 2^24，
 *   因此 float32 与 double 都能精确表示，CPU/GPU 结果逐位相同。
 * 梯度部分再做实数运算，误差落在 1e-7 量级，对 30 单位的地形高度是无关紧要的。
 */

const F3 = 1 / 3
const G3 = 1 / 6
const NS_X = 0.142857142857 * 2 - 0
const NS_Y = 0.142857142857 * 0.5 - 1
const NS_Z = 0.142857142857 * 1 - 0

// GPU 侧写的是 x - floor(x * (1.0/289.0)) * 289.0：乘的是一个 float32 的倒数。
// 这里用 Math.fround 复刻同样的 float32 乘法，否则 x 恰好是 289 的整数倍时
// 两边的 floor 可能差 1，permute 出来是 289 而不是 0，地形h会在个别格子对不上。
const INV289 = Math.fround(1 / 289)
const mod289 = (x) => x - Math.floor(Math.fround(x * INV289)) * 289
const permute = (x) => mod289((x * 34 + 1) * x)
const taylorInvSqrt = (r) => 1.79284291400159 - 0.85373472095314 * r
const step = (a, b) => (b >= a ? 1 : 0)

export function snoise3 (vx, vy, vz) {
  const s = (vx + vy + vz) * F3
  const ix = Math.floor(vx + s)
  const iy = Math.floor(vy + s)
  const iz = Math.floor(vz + s)
  const t = (ix + iy + iz) * G3

  const x0x = vx - ix + t
  const x0y = vy - iy + t
  const x0z = vz - iz + t

  // g = step(x0.yzx, x0.xyz)
  const gx = step(x0y, x0x)
  const gy = step(x0z, x0y)
  const gz = step(x0x, x0z)
  const lx = 1 - gx
  const ly = 1 - gy
  const lz = 1 - gz
  // i1 = min(g, l.zxy) / i2 = max(g, l.zxy)
  const i1x = Math.min(gx, lz)
  const i1y = Math.min(gy, lx)
  const i1z = Math.min(gz, ly)
  const i2x = Math.max(gx, lz)
  const i2y = Math.max(gy, lx)
  const i2z = Math.max(gz, ly)

  const x1x = x0x - i1x + G3
  const x1y = x0y - i1y + G3
  const x1z = x0z - i1z + G3
  const x2x = x0x - i2x + F3
  const x2y = x0y - i2y + F3
  const x2z = x0z - i2z + F3
  const x3x = x0x - 0.5
  const x3y = x0y - 0.5
  const x3z = x0z - 0.5

  const Ix = mod289(ix)
  const Iy = mod289(iy)
  const Iz = mod289(iz)

  const p0 = permute(permute(permute(Iz) + Iy) + Ix)
  const p1 = permute(permute(permute(Iz + i1z) + Iy + i1y) + Ix + i1x)
  const p2 = permute(permute(permute(Iz + i2z) + Iy + i2y) + Ix + i2x)
  const p3 = permute(permute(permute(Iz + 1) + Iy + 1) + Ix + 1)

  const j0 = p0 - 49 * Math.floor(p0 * NS_Z * NS_Z)
  const j1 = p1 - 49 * Math.floor(p1 * NS_Z * NS_Z)
  const j2 = p2 - 49 * Math.floor(p2 * NS_Z * NS_Z)
  const j3 = p3 - 49 * Math.floor(p3 * NS_Z * NS_Z)

  const xa0 = Math.floor(j0 * NS_Z); const ya0 = Math.floor(j0 - 7 * xa0)
  const xa1 = Math.floor(j1 * NS_Z); const ya1 = Math.floor(j1 - 7 * xa1)
  const xa2 = Math.floor(j2 * NS_Z); const ya2 = Math.floor(j2 - 7 * xa2)
  const xa3 = Math.floor(j3 * NS_Z); const ya3 = Math.floor(j3 - 7 * xa3)

  const Xa = [xa0 * NS_X + NS_Y, xa1 * NS_X + NS_Y, xa2 * NS_X + NS_Y, xa3 * NS_X + NS_Y]
  const Ya = [ya0 * NS_X + NS_Y, ya1 * NS_X + NS_Y, ya2 * NS_X + NS_Y, ya3 * NS_X + NS_Y]
  const Ha = [
    1 - Math.abs(Xa[0]) - Math.abs(Ya[0]),
    1 - Math.abs(Xa[1]) - Math.abs(Ya[1]),
    1 - Math.abs(Xa[2]) - Math.abs(Ya[2]),
    1 - Math.abs(Xa[3]) - Math.abs(Ya[3])
  ]

  // b0 = (x.xy, y.xy)，b1 = (x.zw, y.zw)
  const b0 = [Xa[0], Xa[1], Ya[0], Ya[1]]
  const b1 = [Xa[2], Xa[3], Ya[2], Ya[3]]
  const sh = Ha.map(h => -step(h, 0))        // -step(h, 0)
  const s0 = b0.map(v => Math.floor(v) * 2 + 1)
  const s1 = b1.map(v => Math.floor(v) * 2 + 1)

  // a0 = b0.xzyw + s0.xzyw * sh.xxyy
  const a0 = [
    b0[0] + s0[0] * sh[0],
    b0[2] + s0[2] * sh[0],
    b0[1] + s0[1] * sh[1],
    b0[3] + s0[3] * sh[1]
  ]
  // a1 = b1.xzyw + s1.xzyw * sh.zzww
  const a1 = [
    b1[0] + s1[0] * sh[2],
    b1[2] + s1[2] * sh[2],
    b1[1] + s1[1] * sh[3],
    b1[3] + s1[3] * sh[3]
  ]

  const grads = [
    [a0[0], a0[1], Ha[0]],
    [a0[2], a0[3], Ha[1]],
    [a1[0], a1[1], Ha[2]],
    [a1[2], a1[3], Ha[3]]
  ]
  const xs = [[x0x, x0y, x0z], [x1x, x1y, x1z], [x2x, x2y, x2z], [x3x, x3y, x3z]]

  let out = 0
  for (let i = 0; i < 4; i++) {
    const g = grads[i]
    const n = taylorInvSqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2])
    g[0] *= n; g[1] *= n; g[2] *= n
    const x = xs[i]
    let m = 0.6 - (x[0] * x[0] + x[1] * x[1] + x[2] * x[2])
    m = m > 0 ? m : 0
    m *= m
    out += m * m * (g[0] * x[0] + g[1] * x[1] + g[2] * x[2])
  }
  return 42 * out
}

/** 与 shader 里 tFbm 完全一致的 4 阶分形 */
export function fbm3 (x, y, z, octaves = 4) {
  let s = 0
  let a = 0.5
  let px = x
  let py = y
  let pz = z
  for (let i = 0; i < octaves; i++) {
    s += a * snoise3(px, py, pz)
    px *= 2.03; py *= 2.03; pz *= 2.03
    a *= 0.5
  }
  return s
}

/**
 * 地形高度（归一化，约 -1..1），与 PlanetTerrain 的 terrainH() 逐行对应。
 * R 是行星球体半径（局部单位）。
 */
export function terrainNoise (px, py, pz, R) {
  const k1 = 2.4 / R
  const k2 = 8.0 / R
  const k3 = 19.0 / R
  const a = fbm3(px * k1 + 11.0, py * k1 + 11.0, pz * k1 + 11.0)
  const b = fbm3(px * k2 - 4.0, py * k2 - 4.0, pz * k2 - 4.0)
  const c = 1 - Math.abs(fbm3(px * k3 + 2.0, py * k3 + 2.0, pz * k3 + 2.0))
  return a * 0.62 + b * 0.30 + (c * c - 0.45) * 0.30
}