<script setup>
import { ref, watch, onMounted, computed } from 'vue'

const props = defineProps({
  map: { type: Object, default: null }
})

const canvas = ref(null)
const SIZE = 168

const mode = computed(() => (props.map && props.map.mode) || 'local')
const title = computed(() => (mode.value === 'galaxy' ? '银河投影 · GALAXY' : '黄道投影 · ECLIPTIC'))
const scaleLabel = computed(() => {
  if (mode.value !== 'galaxy') return '对数比例 · 0.1—30 AU'
  const n = props.map && props.map.galaxy && props.map.galaxy.real
  return n ? `真实星表 · Hipparcos ${n}` : '压缩星图 · 3.0 ly 直径'
})

function draw (m) {
  const c = canvas.value
  if (!c || !m) return
  const ctx = c.getContext('2d')
  const dpr = window.devicePixelRatio || 1
  if (c.width !== SIZE * dpr) {
    c.width = SIZE * dpr
    c.height = SIZE * dpr
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, SIZE, SIZE)
  if (m.mode === 'galaxy' && m.galaxy) drawGalaxy(ctx, m.galaxy)
  else drawLocal(ctx, m)
}

function drawLocal (ctx, m) {
  const cx = SIZE / 2
  const cy = SIZE / 2
  const scale = (r) => 7 + 58 * (Math.log10(1 + r) / Math.log10(31))

  // 参考圆
  ctx.strokeStyle = 'rgba(110,200,230,0.10)'
  ctx.lineWidth = 1
  for (const r of [0.39, 1, 5.2, 9.5, 19.2, 30.1]) {
    ctx.beginPath()
    ctx.arc(cx, cy, scale(r), 0, Math.PI * 2)
    ctx.stroke()
  }

  // 太阳：星图上只剩一个空的圆 —— 它不在了
  ctx.strokeStyle = 'rgba(255,190,120,0.35)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.arc(cx, cy, 7, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = 'rgba(255,190,120,0.35)'
  ctx.beginPath()
  ctx.arc(cx, cy, 1.2, 0, Math.PI * 2)
  ctx.fill()

  // 行星
  for (const p of m.planets) {
    const r = Math.hypot(p.x, p.z)
    const a = Math.atan2(p.z, p.x)
    const rad = scale(r)
    const x = cx + Math.cos(a) * rad
    const y = cy + Math.sin(a) * rad
    ctx.fillStyle = p.color
    ctx.beginPath()
    ctx.arc(x, y, 1.9, 0, Math.PI * 2)
    ctx.fill()
  }

  // 幻象：星图上多出来的那个点
  if (m.phantom) {
    const pr = Math.hypot(m.phantom.x, m.phantom.z)
    const pa = Math.atan2(m.phantom.z, m.phantom.x)
    const prad = scale(pr)
    const px = cx + Math.cos(pa) * prad
    const py = cy + Math.sin(pa) * prad
    ctx.strokeStyle = 'rgba(200,232,255,0.85)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(px, py, 3.4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = 'rgba(200,232,255,0.35)'
    ctx.beginPath()
    ctx.arc(px, py, 1.4, 0, Math.PI * 2)
    ctx.fill()
  }

  // 飞船
  const sr = Math.hypot(m.ship.x, m.ship.z)
  const sa = Math.atan2(m.ship.z, m.ship.x)
  const srad = scale(sr)
  const sx = cx + Math.cos(sa) * srad
  const sy = cy + Math.sin(sa) * srad
  ctx.fillStyle = '#7dffb0'
  ctx.beginPath()
  ctx.arc(sx, sy, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(125,255,176,0.55)'
  ctx.beginPath()
  ctx.arc(sx, sy, 6 + Math.sin(Date.now() / 320) * 1.5, 0, Math.PI * 2)
  ctx.stroke()
}

function drawGalaxy (ctx, g) {
  const cx = SIZE / 2
  const cy = SIZE / 2
  const R = 72
  const k = R / g.radius
  const px = (x) => cx + x * k
  const py = (z) => cy + z * k

  // 银河盘
  ctx.fillStyle = 'rgba(120,170,255,0.30)'
  for (const p of g.points) {
    if (p.c === 'real') continue
    const x = px(p.x)
    const y = py(p.z)
    if (x < 0 || x > SIZE || y < 0 || y > SIZE) continue
    ctx.fillRect(x, y, 1.2, 1.2)
  }

  // 真实星表（Hipparcos）采样点：极小的暖白点
  ctx.fillStyle = 'rgba(226,238,255,0.62)'
  for (const p of g.points) {
    if (p.c !== 'real') continue
    const x = px(p.x)
    const y = py(p.z)
    if (x < 0 || x > SIZE || y < 0 || y > SIZE) continue
    ctx.fillRect(x, y, 0.9, 0.9)
  }

  // 恒星
  for (const s of g.stars) {
    const x = px(s.x)
    const y = py(s.z)
    ctx.fillStyle = s.color
    ctx.globalAlpha = 0.85
    ctx.beginPath()
    ctx.arc(x, y, 1.7, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  // 锁定目标
  if (g.target) {
    const x = px(g.target.x)
    const y = py(g.target.z)
    ctx.strokeStyle = 'rgba(111,227,255,0.9)'
    ctx.lineWidth = 1
    ctx.setLineDash([2, 3])
    ctx.beginPath()
    ctx.moveTo(px(g.ship.x), py(g.ship.z))
    ctx.lineTo(x, y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.arc(x, y, 4.4, 0, Math.PI * 2)
    ctx.stroke()
  }

  // 飞船
  const sx = Math.max(4, Math.min(SIZE - 4, px(g.ship.x)))
  const sy = Math.max(4, Math.min(SIZE - 4, py(g.ship.z)))
  ctx.fillStyle = '#7dffb0'
  ctx.beginPath()
  ctx.arc(sx, sy, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(125,255,176,0.5)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(sx, sy, 6 + Math.sin(Date.now() / 320) * 1.5, 0, Math.PI * 2)
  ctx.stroke()
}

watch(() => props.map, draw)
onMounted(() => draw(props.map))
</script>

<template>
  <div class="orbit-map">
    <div class="label" style="margin-bottom:4px">{{ title }}</div>
    <canvas ref="canvas" :style="{ width: SIZE + 'px', height: SIZE + 'px' }"></canvas>
    <div class="map-scale">{{ scaleLabel }} · M 切换</div>
  </div>
</template>

<style scoped>
.orbit-map {
  background: linear-gradient(180deg, rgba(6, 18, 28, 0.6), rgba(4, 10, 18, 0.3));
  border: 1px solid rgba(111, 227, 255, 0.16);
  padding: 8px 10px 6px;
  backdrop-filter: blur(5px);
}
.map-scale {
  font-family: var(--mono);
  font-size: 8px;
  letter-spacing: 0.18em;
  color: rgba(130, 180, 205, 0.4);
  text-align: center;
  margin-top: 2px;
}
</style>