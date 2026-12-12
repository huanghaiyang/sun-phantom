// ── 世界尺度 ─────────────────────────────────────────────────────────────
// 轨道距离严格按真实天文单位等比缩放；天体半径做了有限放大以保证可观赏性。
export const AU = 1200                       // 1 天文单位 = 1200 世界单位
export const KM_PER_AU = 1.495978707e8
export const UNITS_PER_KM = AU / KM_PER_AU   // ≈ 8.02e-6
export const AU_PER_UNIT = 1 / AU

export const SUN_RADIUS_KM = 696340
export const SUN_RADIUS = 16                 // 视觉半径（真实值约 5.6，放大约 2.9 倍）

// 游戏时间加速：1 真实秒 ≈ 5.8 游戏日，地球公转约 63 真实秒
export const TIME_SCALE = 5e5

// 飞船
export const SHIP_LENGTH = 6.4
export const MAX_ACCEL = 14                  // 单位/秒²（≈3.5 km/s²，聚变推进）
export const BOOST_ACCEL = 24
export const MAX_SPEED = 95                  // ≈23.7 km/s（游戏时钟换算）
export const RCS_ACCEL = 12
export const MAX_FUEL = 100

// 太阳引力。漫游模式下太阳是幻象，不提供真实引力场。
export const GRAVITY_K = 0                   // a = K / r²

// ── 幻象（太阳）─────────────────────────────────────────────────────────
// 太阳在星图上消失了，但它会以幻象形式跟着飞船，距离与强度随剧情推进。
export const PHANTOM_START_DIST = 3.4 * 1200 // 幻象初始距离（世界单位，约 3.4 AU）
export const PHANTOM_MIN_DIST = 0.30 * 1200  // 幻象最近只能到 0.30 AU（再近就是结局）
export const PHANTOM_TOUCH_DIST = 0.16 * 1200 // 进入此距离 = 追进幻象，触发结局
export const BEACON_DIST = 5.0 * 1200        // 「空白星图信标」距离

// ── 银河系 / 跃迁 / 巡航 ────────────────────────────────────────────────
// 星图做了压缩：1 光年 = 60000 世界单位（真实比例下 1 ly ≈ 6.3 万 AU，无法直接渲染）
export const LY = 60000
export const GALAXY_RADIUS = 92000           // 银河盘半径（≈1.5 ly，压缩标尺）
export const GALAXY_STAR_COUNT = 26000
export const GALAXY_BAND_COUNT = 8200
export const GALAXY_HALO_COUNT = 3200

export const CRUISE_MAX_SPEED = 2600         // 巡航极速（≈648 km/s 换算值）
export const CRUISE_ACCEL = 300              // 巡航加速度（单位/秒²）
export const CRUISE_FUEL = 1.5               // 巡航额外耗油 %/秒

export const WARP_CHARGE_TIME = 1.3          // 跃迁充能（秒）
export const WARP_TRANSIT = 0.95             // 跃迁穿越时长（秒）
export const WARP_COOLDOWN = 1.0
export const WARP_RANGE = 0.46 * LY          // 无锁定目标时的自由跃迁距离
export const WARP_FUEL_COST = 10
export const WARP_CONE = 0.90                // 锁定锥（cos 值，约 26°）
export const WARP_ARRIVE = 1600               // 抵达恒星时保持的距离

// ── 真实恒星层（NASA HEASARC · Hipparcos 主表）────────────────────────────
// 方向按真实赤经/赤纬还原；距离用 r = RMAX * (d/DMAX)^P 做单调径向压缩，
// 压缩后近邻真实星落在银河盘内侧，远处银河带仍由程序化点云补足。
export const REAL_STAR_DMAX = 3400           // 含天津四(约3229 ly)、参宿二(约1342 ly)等超远亮星
export const REAL_STAR_RMAX = 60000
export const REAL_STAR_P = 0.42

// 银道面姿态（J2000）：银河北极指向 RA 192.85948° / Dec +27.12825°。
// 用它把整套天球坐标系转成"银道面 = 水平面"，程序化银河盘才和真实星位对齐。
export const GALACTIC_POLE_RA = 192.85948
export const GALACTIC_POLE_DEC = 27.12825

// 热力模型
export const HEAT_MAX = 100
export const RADIATOR_COOL = 3.4             // %/秒（满散热时）
export const OVERHEAT_DAMAGE = 4.2           // %/秒

export const TAU = Math.PI * 2

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

