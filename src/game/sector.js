/**
 * 星域（Sector）—— 让"多彩空间"不是一句形容词
 *
 * 银河盘被切成若干气质不同的星区：冷蓝的猎户臂、玫红的礁湖、青绿的蛇夫暗流、
 * 琥珀色的金乌区、近乎全黑的寂海、紫罗兰的紫潮。
 * 调色板按飞船所在位置做连续加权混合（不是硬切格），所以巡航时会看到颜色缓慢漂移。
 */

export const SECTORS = [
  {
    name: '猎户臂',
    a: [0.045, 0.090, 0.200],
    b: [0.105, 0.038, 0.150],
    c: [0.020, 0.105, 0.115],
    band: 1.00,
    glow: 0x6fa8ff
  },
  {
    name: '礁湖星云',
    a: [0.150, 0.045, 0.120],
    b: [0.200, 0.060, 0.090],
    c: [0.090, 0.030, 0.140],
    band: 0.86,
    glow: 0xff7ab8
  },
  {
    name: '蛇夫暗流',
    a: [0.020, 0.130, 0.110],
    b: [0.030, 0.160, 0.150],
    c: [0.060, 0.100, 0.060],
    band: 0.74,
    glow: 0x63ffd0
  },
  {
    name: '金乌星区',
    a: [0.180, 0.120, 0.045],
    b: [0.200, 0.090, 0.040],
    c: [0.120, 0.150, 0.090],
    band: 0.95,
    glow: 0xffc46e
  },
  {
    name: '寂海',
    a: [0.012, 0.020, 0.040],
    b: [0.030, 0.020, 0.050],
    c: [0.010, 0.030, 0.040],
    band: 0.52,
    glow: 0x4a6fa8
  },
  {
    name: '紫潮',
    a: [0.090, 0.040, 0.180],
    b: [0.140, 0.050, 0.200],
    c: [0.040, 0.050, 0.140],
    band: 1.06,
    glow: 0xb07aff
  }
]

// 黄金角分布的方向向量（保留给远处的气云布局用）
const DIRS = SECTORS.map((_, i) => {
  const a = i * 2.399963
  const y = (i / (SECTORS.length - 1)) * 1.6 - 0.8
  const r = Math.sqrt(Math.max(0.01, 1 - y * y))
  return [Math.cos(a) * r, y, Math.sin(a) * r]
})

const TAU = Math.PI * 2
const SPAN = TAU / SECTORS.length    // 每 60° 一个星区
const K_R = 1 / 62000                // 径向扭转尺度

/**
 * 星域采样。
 *
 * 早先用「六个黄金角方向 · sin 点积」做加权，结果六个方向锥只覆盖了盘面的一小块，
 * 22 颗具名恒星全部落在同两个星区里——彩色星域等于只有两色。
 * 现在改成按**银道面方位角**均分六个扇区（每 60°），边界用 cos 高次幂平滑过渡，
 * 再按半径做一层扭转：飞得越远，颜色沿航迹漂移得越明显，不是同心圆色环。
 */
export function sectorAt (pos) {
  const r = Math.hypot(pos.x, pos.z)
  const phi = Math.atan2(pos.z, pos.x)
  const twist = r * K_R * 1.75
  // 银道面外的偏移也微调相位，俯冲/爬升时天色会变一点
  const lift = pos.y * K_R * 0.6
  const weights = SECTORS.map((_, i) => {
    const v = 0.5 + 0.5 * Math.cos(phi - i * SPAN - twist + lift)
    // 7 次幂：主导区很纯，交界 20° 左右平滑过渡，不会出现六条硬边
    return 0.02 + Math.pow(v, 7)
  })
  let sum = 0
  for (const w of weights) sum += w
  let best = 0
  for (let i = 1; i < weights.length; i++) if (weights[i] > weights[best]) best = i

  const a = [0, 0, 0]
  const b = [0, 0, 0]
  const c = [0, 0, 0]
  let band = 0
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] / sum
    const s = SECTORS[i]
    for (let k = 0; k < 3; k++) {
      a[k] += s.a[k] * w
      b[k] += s.b[k] * w
      c[k] += s.c[k] * w
    }
    band += s.band * w
  }
  return { name: SECTORS[best].name, a, b, c, band }
}