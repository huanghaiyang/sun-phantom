// ── 世界尺度（真实比例）──────────────────────────────────────────────────
// 1 世界单位 = 4.6875 m。飞船 6.4 u = 30 m，地球 1.36e6 u = 6371 km，
// 二者比例严格 1:425,000 —— 与真实一致，不再做任何视觉放大。
export const SHIP_LENGTH = 6.4               // 30 m 飞船
export const SHIP_LENGTH_KM = 0.03
export const UNITS_PER_KM = SHIP_LENGTH / SHIP_LENGTH_KM   // ≈ 213.33
export const KM_PER_UNIT = 1 / UNITS_PER_KM

export const KM_PER_AU = 1.495978707e8
export const AU = KM_PER_AU * UNITS_PER_KM   // ≈ 3.19e10
export const AU_PER_UNIT = 1 / AU

export const SUN_RADIUS_KM = 696340
export const SUN_RADIUS = SUN_RADIUS_KM * UNITS_PER_KM   // 真实半径，无放大

// 游戏时间加速：1 真实秒 ≈ 5.8 游戏日，地球公转约 63 真实秒
export const TIME_SCALE = 5e5

// 飞船
export const MAX_ACCEL = 260                 // 单位/秒²（≈1.2 km/s²）
export const BOOST_ACCEL = 420
export const MAX_SPEED = 2400                // ≈11.2 km/s，够逃逸地球
export const RCS_ACCEL = 60
export const MAX_FUEL = 100

// 太阳引力。漫游模式下太阳是幻象，不提供真实引力场。
export const GRAVITY_K = 0                   // a = K / r²

// ── 幻象（太阳）─────────────────────────────────────────────────────────
export const PHANTOM_START_DIST = 3.4 * AU
export const PHANTOM_MIN_DIST = 0.30 * AU
export const PHANTOM_TOUCH_DIST = 0.16 * AU
export const BEACON_DIST = 5.0 * AU

// ── 银河系 / 跃迁 / 巡航 ────────────────────────────────────────────────
// 恒星层压缩：真实 1 ly ≈ 2.0e15 u，压缩到 1e13 u（约 200×），
// 仍保证 1 AU（3.19e10 u）远小于 1 ly，行星系不会被星图图层压扁。
export const LY = 1.0e13
export const GALAXY_RADIUS = 1.55e13
export const GALAXY_STAR_COUNT = 26000
export const GALAXY_BAND_COUNT = 8200
export const GALAXY_HALO_COUNT = 3200

export const CRUISE_MAX_SPEED = 2600 * UNITS_PER_KM
export const CRUISE_ACCEL = 300 * UNITS_PER_KM
export const CRUISE_FUEL = 1.5

export const WARP_CHARGE_TIME = 1.3
export const WARP_TRANSIT = 0.95
export const WARP_COOLDOWN = 1.0
export const WARP_RANGE = 0.46 * LY
export const WARP_FUEL_COST = 10
export const WARP_CONE = 0.90
export const WARP_ARRIVE = 1.35 * AU          // 抵达恒星时保持约 1.35 AU

// ── 真实恒星层（NASA HEASARC · Hipparcos 主表）────────────────────────────
export const REAL_STAR_DMAX = 3400
export const REAL_STAR_RMAX = 1.2e13
export const REAL_STAR_P = 0.42

// 银道面姿态（J2000）
export const GALACTIC_POLE_RA = 192.85948
export const GALACTIC_POLE_DEC = 27.12825

// 热力模型
export const HEAT_MAX = 100
export const RADIATOR_COOL = 3.4
export const OVERHEAT_DAMAGE = 4.2

export const TAU = Math.PI * 2

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}