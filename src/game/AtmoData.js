import ATMO_JSON from '../../public/data/atmospheres.json'

/**
 * 大气物理数据的前端入口。
 *
 * 数据不是手调的：`atmosphere/` 下的 C++ 引擎对每个天体做静力平衡分层、
 * Mie 云滴计算、吸收带累加，再烘焙成 `public/data/atmospheres.json`。
 * 这里只负责把 id → 数据，以及把程序化行星的 type → 原型 id。
 *
 * 为什么要"原型"：银河里 5 万颗天体不可能逐个建模，但每颗都属于某个体型
 * （热木星/海洋行星/熔岩世界…），各体型的物理参数差异巨大，用原型就能让
 * 每一颗都有自己合理的大气，而不是共用一套硬编码系数。
 */

const BODIES = ATMO_JSON.bodies

/** 无大气天体（大气顶 < 1 km 或全零） */
export function hasAtmosphere(id) {
  const b = BODIES[id]
  return !!b && b.topKm > 1 && (b.betaR[2] > 0 || b.betaM[0] > 0)
}

export function atmoSpec(id) {
  const b = BODIES[id]
  if (!b || b.topKm < 1) return null
  return {
    id,
    name: b.name,
    topKm: b.topKm,
    scaleHeightKm: b.scaleHeightKm,
    betaR: b.betaR,
    betaM: b.betaM,
    betaA: b.betaA,
    mieG: b.mieG,
    skyRGB: b.skyRGB,
    hazeRGB: b.hazeRGB,
    horizonRGB: b.horizonRGB,
    sunsetRGB: b.sunsetRGB,
    cloud: b.cloud,
    surfaceTempK: b.surfaceTempK,
    pressurePa: b.pressurePa
  }
}

/**
 * 程序化行星 → 原型。判据与 C++ 的 archetypeFor 一致：
 * 先看类型（气态/冰/岩/熔岩/海洋），再看温度，最后看是否太小而无大气。
 */
export function archetypeFor(type, radiusKm, tempK = 288) {
  const t = String(type || '').toLowerCase()
  const r = radiusKm || 6000
  if (r < 400) return null                     // 小行星/碎石：无大气
  if (t.includes('gas') || t.includes('jupiter')) {
    if (tempK > 1400) return 'ultraHotJupiter'
    if (tempK > 800) return 'hotJupiter'
    if (tempK > 400) return 'warmJupiter'
    return r > 60000 ? 'jupiter' : 'warmJupiter'
  }
  if (t.includes('ice') || t.includes('neptune') || t.includes('uranus')) {
    if (tempK < 120) return r > 20000 ? 'neptune' : 'miniNeptune'
    return 'subNeptune'
  }
  if (t.includes('lava') || t.includes('volcan')) return 'lavaWorld'
  if (t.includes('ocean') || t.includes('water')) return 'oceanWorld'
  if (t.includes('desert') || t.includes('arid')) return 'desertWorld'
  if (t.includes('rock') || t.includes('terran') || t.includes('earth')) {
    if (tempK > 700) return 'lavaWorld'
    if (tempK < 180) return 'iceWorld'
    if (r > 12000) return 'superEarth'
    return 'superEarth'
  }
  return tempK < 150 ? 'thinRock' : 'desertWorld'
}

export function atmoSpecForArchetype(type, radiusKm, tempK) {
  const id = archetypeFor(type, radiusKm, tempK)
  return id ? atmoSpec(id) : null
}

export const atmoBodyCount = Object.keys(BODIES).length

/** 线性 RGB [0..1] → THREE 可用的十六进制色号（烘焙颜色是线性空间，需转到 sRGB 显示） */
export function rgbOf(rgb) {
  if (!rgb) return 0x446688
  const to = (v) => {
    const c = Math.max(0, Math.min(1, v))
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
    return Math.round(Math.max(0, Math.min(1, s)) * 255)
  }
  return (to(rgb[0]) << 16) | (to(rgb[1]) << 8) | to(rgb[2])
}