import * as THREE from 'three'
import { AU, TAU, UNITS_PER_KM } from './constants.js'

/**
 * 真实轨道根数（J2000.0 历元，近似值，来源 NASA/JPL 行星事实表）。
 * a: 半长轴(AU)  e: 偏心率  i: 轨道倾角(°)  om: 升交点黄经(°)
 * wbar: 近日点黄经(°)  L: 平黄经(°)  period: 恒星周期(日)
 * radiusKm: 赤道半径  day: 自转周期(日，负值为逆行)
 */
export const PLANETS = [
  { id: 'mercury', name: '水星', en: 'MERCURY', a: 0.387098, e: 0.205630, i: 7.005, om: 48.331, wbar: 77.456, L: 252.251, period: 87.969, radiusKm: 2439.7, day: 58.646, color: 0x8d8175, map: 0xb5a89a },
  { id: 'venus',   name: '金星', en: 'VENUS',   a: 0.723332, e: 0.006772, i: 3.395, om: 76.680, wbar: 131.533, L: 181.980, period: 224.701, radiusKm: 6051.8, day: -243.02, color: 0xd9b27a, map: 0xf0d3a0 },
  { id: 'earth',   name: '地球', en: 'EARTH',   a: 1.000000, e: 0.016709, i: 0.000, om: 0.0,    wbar: 102.947, L: 100.464, period: 365.256, radiusKm: 6371.0, day: 0.997, color: 0x2b6fd6, map: 0x3b86e6 },
  { id: 'mars',    name: '火星', en: 'MARS',    a: 1.523679, e: 0.093400, i: 1.850, om: 49.558, wbar: 336.041, L: 355.453, period: 686.980, radiusKm: 3389.5, day: 1.026, color: 0xb04a2a, map: 0xd2663c },
  { id: 'jupiter', name: '木星', en: 'JUPITER', a: 5.202603, e: 0.048386, i: 1.304, om: 100.464, wbar: 14.331, L: 34.396, period: 4332.589, radiusKm: 69911, day: 0.414, color: 0xc9a882, map: 0xe0c3a0 },
  { id: 'saturn',  name: '土星', en: 'SATURN',  a: 9.554909, e: 0.055508, i: 2.485, om: 113.666, wbar: 93.057, L: 49.954, period: 10759.22, radiusKm: 58232, day: 0.444, color: 0xd9c79a, map: 0xe8d7ac, ring: true },
  { id: 'uranus',  name: '天王星', en: 'URANUS', a: 19.21845, e: 0.046296, i: 0.773, om: 74.006, wbar: 173.005, L: 313.238, period: 30685.4, radiusKm: 25362, day: -0.718, color: 0x9fdcea, map: 0xbdeef6 },
  { id: 'neptune', name: '海王星', en: 'NEPTUNE', a: 30.11039, e: 0.008590, i: 1.770, om: 131.784, wbar: 48.124, L: 304.880, period: 60189.0, radiusKm: 24622, day: 0.671, color: 0x4a6fd4, map: 0x6288e8 }
]

const DEG = Math.PI / 180

/** 开普勒方程 M = E - e·sinE，牛顿迭代 */
export function solveKepler (M, e) {
  let E = M + e * Math.sin(M)
  for (let k = 0; k < 6; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
    E -= dE
    if (Math.abs(dE) < 1e-10) break
  }
  return E
}

/** 由轨道根数求日心黄道坐标（单位：世界单位） */
export function stateAtEpoch (p, days) {
  const n = 360 / p.period
  const M = ((p.L - p.wbar) + n * days) * DEG
  const E = solveKepler(M, p.e)
  const xv = p.a * (Math.cos(E) - p.e)
  const yv = p.a * Math.sqrt(1 - p.e * p.e) * Math.sin(E)
  const r = Math.hypot(xv, yv)
  const nu = Math.atan2(yv, xv)
  const w = (p.wbar - p.om) * DEG
  const om = p.om * DEG
  const inc = p.i * DEG
  const u = nu + w
  const cosU = Math.cos(u), sinU = Math.sin(u)
  const cosOm = Math.cos(om), sinOm = Math.sin(om)
  const cosI = Math.cos(inc)
  const X = r * (cosOm * cosU - sinOm * sinU * cosI)
  const Y = r * (sinOm * cosU + cosOm * sinU * cosI)
  const Z = r * sinU * Math.sin(inc)
  // 黄道 XZ 平面（黄道北 = +Y）
  return new THREE.Vector3(X * AU, Z * AU, -Y * AU)
}

/** 生成整条轨道线（一个周期采样） */
export function orbitLine (p, segments = 512) {
  const pts = []
  for (let k = 0; k <= segments; k++) {
    const days = (k / segments) * p.period
    pts.push(stateAtEpoch(p, days).multiplyScalar(1 / AU))
  }
  // 转回世界单位
  return pts.map(v => v.multiplyScalar(AU))
}

/** 显示半径：真实比例太小，做有限放大以便观赏 */
export function displayRadius (p) {
  const real = p.radiusKm * UNITS_PER_KM
  return Math.max(0.75, real * 26)
}

export function orbitalSpeed (p, rAU) {
  // 圆轨道近似，km/s（用于 HUD 展示）
  const mu = 1.32712440018e11
  return Math.sqrt(mu / (rAU * 1.495978707e8))
}