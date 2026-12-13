<script setup>
import { computed } from 'vue'
import OrbitMap from './OrbitMap.vue'

const props = defineProps({
  s: { type: Object, required: true }
})
const emit = defineEmits(['pick-star', 'map-jump', 'map-close'])

const map = computed(() => props.s.starMap || null)
const mapHover = computed(() => (map.value && (map.value.hover || map.value.selected)) || null)
const aim = computed(() => props.s.aim || null)
const aimLabel = computed(() => {
  const a = aim.value
  if (!a) return ''
  if (a.kind === 'planet') {
    const au = a.distAU
    return au < 0.02 ? (au * 1.496e8).toFixed(0) + ' km' : au.toFixed(3) + ' AU'
  }
  return a.distLy.toFixed(2) + ' ly'
})

const heatClass = computed(() => (props.s.heat > 88 ? 'danger' : ''))
const hullPct = computed(() => Math.max(0, Math.min(100, props.s.hull)))
const heatPct = computed(() => Math.max(0, Math.min(100, props.s.heat)))
const radPct = computed(() => Math.max(0, Math.min(100, props.s.radiation)))
const phantomPct = computed(() => Math.max(0, Math.min(100, (props.s.phantom || 0) * 100)))

const clock = computed(() => {
  const d = props.s.missionDays || 0
  const day = Math.floor(d)
  const frac = d - day
  const hh = Math.floor(frac * 24)
  const mm = Math.floor((frac * 24 - hh) * 60)
  return `D+${String(day).padStart(2, '0')} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
})

const distLabel = computed(() => {
  const au = props.s.distAU || 0
  if (au < 0.02) return (au * 1.496e8).toFixed(0) + ' km'
  return au.toFixed(4) + ' AU'
})

const velVec = computed(() => props.s.velScreen)

// 局地距离（世界单位 → 公里 / AU）：本系天体不该用光年读数
const fmtDist = (u) => {
  if (u === undefined || u === null) return '—'
  const km = u / 213.333
  if (km > 5e6) return (km / 1.496e8).toFixed(2) + ' AU'
  if (km > 1e4) return (km / 1e4).toFixed(1) + ' 万km'
  return Math.round(km).toLocaleString() + ' km'
}

const warp = computed(() => props.s.warp || { phase: 'idle', charge: 0, cooldown: 0, target: '', targetHip: '', targetSky: '', targetRealLy: 0, targetLy: 0, range: 535, ready: true })

const warpLabel = computed(() => {
  const w = warp.value
  if (w.phase === 'transit') return '穿越中'
  if (w.phase === 'charge') return Math.round(w.charge * 100) + '%'
  if (!w.ready) return '燃料不足'
  if (w.cooldown > 0) return '冷却'
  return '就绪'
})

const warpColor = computed(() => {
  const w = warp.value
  if (w.phase === 'transit') return '#ffffff'
  if (w.phase === 'charge') return '#6fe3ff'
  if (!w.ready) return '#ff6a6a'
  if (w.cooldown > 0) return '#ffb14e'
  return '#7dffb0'
})

const warpVeil = computed(() => {
  const w = warp.value
  if (w.phase === 'transit') return 1
  return Math.min(0.5, (w.charge || 0) * 0.55)
})
</script>

<template>
  <div class="hud" :class="{ 'map-open': !!map }">
    <!-- 顶部 -->
    <div class="hud-top">
      <div class="hud-panel" style="min-width: 320px; max-width: 44vw;">
        <div class="label">当前任务 / OBJECTIVE</div>
        <div class="objective-title">{{ s.objective }}</div>
        <div class="objective-sub">{{ s.objectiveSub }}</div>
        <div class="pips" v-if="s.progress && s.progress.total > 0">
          <i class="pip" v-for="i in s.progress.total" :key="i" :class="{ on: i <= s.progress.n }"></i>
        </div>
      </div>

      <div class="hud-panel" style="text-align: center;">
        <div class="label">珀耳塞福涅号 · 深空漫游</div>
        <div class="mono" style="font-size: 17px; letter-spacing: 0.16em; color: #e8f6ff;">{{ clock }}</div>
        <div class="objective-sub mono">距幻象 {{ distLabel }}</div>
      </div>

      <div class="hud-panel" style="padding: 0; border: none; background: none; backdrop-filter: none;">
        <OrbitMap :map="s.orbitMap" @pick="(st) => emit('pick-star', st)" />
      </div>
    </div>

    <!-- 警报 -->
    <div class="alert-stack">
      <TransitionGroup name="alert">
        <div v-for="a in s.alerts" :key="a.id" class="alert" :class="a.level">{{ a.text }}</div>
      </TransitionGroup>
    </div>

    <!-- 准星 -->
    <div class="reticle"><span class="dot"></span></div>

    <!-- 准星目标方括号（T 锁定 / 空格跃迁） -->
    <div v-if="aim && aim.onScreen" class="aim-bracket" :class="{ locked: aim.locked }"
         :style="{ left: aim.x + '%', top: aim.y + '%' }">
      <i></i>
      <div class="aim-info">
        <b>{{ aim.name }}</b>
        <span>{{ aim.kind === 'planet' ? '行星 · 近地轨道' : '恒星' }} · {{ aimLabel }}</span>
        <em v-if="aim.locked">已锁定 · 空格跃迁</em>
        <em v-else>T 锁定</em>
      </div>
    </div>
    <div class="vel-vector" v-if="velVec && velVec.ok"
         :style="{ left: velVec.x + '%', top: velVec.y + '%' }"></div>

    <!-- 航点标记 -->
    <div v-for="m in s.markers" :key="m.id" class="marker" :class="{ edge: m.edge }"
         :style="{ left: m.x + '%', top: m.y + '%', color: m.color }">
      <span class="diamond"></span>
      <span class="info">{{ m.label }}<span>{{ m.dist.toFixed(3) }} AU</span></span>
    </div>

    <!-- 左下：推进 -->
    <div class="hud-left hud-panel">
      <div class="label">推进 / PROPULSION</div>
      <div class="mono" style="display:flex; align-items:baseline; gap:8px; margin-bottom:12px;">
        <span style="font-size: 30px; letter-spacing: 0.02em; color:#fff;">{{ s.speedKms.toFixed(1) }}</span>
        <span style="font-size: 10px; letter-spacing: .24em; color: rgba(150,200,225,.6)">KM/S</span>
        <span v-if="s.cruise"
              style="margin-left:auto; font-size:9px; letter-spacing:.2em; color:#7dffb0;">CRUISE</span>
        <span v-else-if="s.boosting && s.throttle > 0.05"
              style="margin-left:auto; font-size:9px; letter-spacing:.2em; color:#ffb14e;">AFTERBURN</span>
      </div>

      <div class="gauge">
        <div class="gauge-head"><span>跃迁场 WARP</span><span class="gauge-val" :style="{ color: warpColor }">{{ warpLabel }}</span></div>
        <div class="bar"><div class="bar-fill warp" :style="{ width: (warp.charge * 100) + '%' }"></div></div>
        <div class="warp-target">
          <span v-if="warp.target">锁定 {{ warp.target }} · {{ warp.targetLy.toFixed(2) }} ly</span>
          <span v-else>自由跃迁 · {{ warp.range.toFixed(0) }} ly</span>
        </div>
        <div class="warp-sky" v-if="warp.target">
          {{ warp.targetHip }} · 距太阳 {{ warp.targetRealLy.toFixed(1) }} ly
        </div>
        <div class="warp-sky" v-if="warp.target">{{ warp.targetSky }}</div>
        <div class="gauge-head" v-if="s.heading" style="justify-content: space-between; margin-top: 6px;">
          <span style="color: #ffbe6e">航向 {{ s.heading.name }}</span>
          <span :style="{ color: (s.heading.aligned || s.heading.arrived) ? '#7dffb0' : '#ffbe6e' }">
            {{ s.heading.arrived ? '已就位 · H 解除' : (s.heading.aligned ? '已对准 · 空格跃迁' : '自动对准中') }} · {{ (s.heading.distLy || 0).toFixed(1) }} ly
          </span>
        </div>
      </div>

      <div class="gauge">
        <div class="gauge-head"><span>节流阀 THR</span><span class="gauge-val">{{ Math.round(s.throttle * 100) }}%</span></div>
        <div class="bar"><div class="bar-fill fuel" :style="{ width: (s.throttle * 100) + '%' }"></div></div>
      </div>
      <div class="gauge">
        <div class="gauge-head"><span>推进剂 FUEL</span>
          <span class="gauge-val" :style="s.dev ? { color: '#7dffb0' } : null">{{ s.dev ? '∞' : Math.round(s.fuel) + '%' }}</span>
        </div>
        <div class="bar"><div class="bar-fill fuel" :style="{ width: (s.dev ? 100 : s.fuel) + '%', opacity: (!s.dev && s.fuel < 16) ? 0.45 : 1 }"></div></div>
      </div>
      <div class="gauge" v-if="s.mining">
        <div class="gauge-head">
          <span>矿石 <b :style="{ color: s.mining.color }">{{ s.mining.name }}</b></span>
          <span class="gauge-val" :style="{ color: s.mining.color }">
            {{ s.mining.full ? '燃料已满' : (s.mining.holding ? '开采中' : 'R 开采') }}
          </span>
        </div>
        <div class="bar">
          <div class="bar-fill" :style="{ width: (s.mining.progress * 100) + '%', background: s.mining.color }"></div>
        </div>
        <div class="warp-sky">储量 {{ s.mining.ore }}/{{ s.mining.oreMax }} · 距 {{ s.mining.dist.toFixed(0) }} u</div>
      </div>
      <div class="gauge-head" style="margin-top:10px; justify-content:space-between;">
        <span>姿态辅助 {{ s.assist ? 'ON' : 'OFF' }}</span>
        <span :style="{ color: s.angularSpeed > 0.12 ? '#ffb14e' : '#7dffb0' }">ω {{ s.angularSpeed.toFixed(2) }}</span>
      </div>
    </div>

    <!-- 右下：船况 -->
    <div class="hud-right hud-panel">
      <div class="label">船体状态 / SYSTEMS
        <span v-if="s.dev" style="color:#7dffb0; border:1px solid rgba(125,255,176,.5); padding:0 5px; margin-left:6px; font-size:10px;">DEV · 无限推进</span>
      </div>
      <div class="gauge">
        <div class="gauge-head"><span>结构 HULL</span><span class="gauge-val">{{ hullPct.toFixed(0) }}%</span></div>
        <div class="bar"><div class="bar-fill hull" :style="{ width: hullPct + '%' }"></div></div>
      </div>
      <div class="gauge">
        <div class="gauge-head"><span>热负荷 HEAT</span><span class="gauge-val" :class="heatClass">{{ heatPct.toFixed(0) }}%</span></div>
        <div class="bar">
          <div class="bar-fill heat" :style="{ width: heatPct + '%', opacity: heatPct > 88 ? 0.7 : 1 }"></div>
        </div>
      </div>
      <div class="gauge">
        <div class="gauge-head"><span>辐射 RAD</span><span class="gauge-val">{{ radPct.toFixed(0) }}</span></div>
        <div class="bar"><div class="bar-fill rad" :style="{ width: radPct + '%' }"></div></div>
      </div>
      <div class="gauge">
        <div class="gauge-head"><span>幻象 PHANTOM</span><span class="gauge-val">{{ phantomPct.toFixed(0) }}%</span></div>
        <div class="bar">
          <div class="bar-fill phantom" :style="{ width: phantomPct + '%' }"></div>
        </div>
      </div>
      <div class="gauge" v-if="s.skirmish && s.skirmish.active">
        <div class="gauge-head">
          <span style="color: #ff9a4d">第三方交火</span>
          <span :style="{ color: s.skirmish.leaving ? '#ffb14e' : '#ff9a4d' }">
            {{ s.skirmish.leaving ? '脱离中' : s.skirmish.a + ' vs ' + s.skirmish.b }}
          </span>
        </div>
        <div class="warp-sky">
          击毁 {{ s.skirmish.kills }} · 我击落 {{ s.skirmish.playerKills }}
          <span v-if="s.skirmish.aggro" style="color:#ff7a5c"> · 已被针对</span>
          <span v-if="s.skirmish.salvage" style="color:#ffd27a"> · 回收舱 {{ s.skirmish.salvage }}</span>
        </div>
      </div>
      <div class="gauge" v-if="s.weapon">
        <div class="gauge-head">
          <span>武器 / WEAPON</span>
          <span :style="{ color: s.weapon.locked ? '#7dffb0' : (s.weapon.rock ? '#ffd28a' : 'rgba(150,200,225,.6)') }">
            <template v-if="s.weapon.locked">锁定 {{ s.weapon.dist.toFixed(1) }} kU</template>
            <template v-else-if="s.weapon.rock">陨石 {{ s.weapon.rock.dist.toFixed(0) }} u</template>
            <template v-else>{{ s.weapon.hasSkirmish ? '搜索目标' : '待机' }}</template>
          </span>
        </div>
        <div class="warp-sky">{{ '左键/L 开火 · 炮管 ' + Math.round(s.weapon.heat) + '%' }}<span v-if="s.weapon.salvage"> · 已回收 {{ s.weapon.salvage }}</span><span v-if="s.ore" style="color:#ffd28a"> · 矿物 {{ s.ore }}</span></div>
      </div>
      <div class="gauge-head" style="margin-top: 10px; justify-content: space-between;">
        <span>最近恒星</span>
        <span v-if="s.nearestStar" :style="{ color: s.nearestStar.color }">
          {{ s.nearestStar.name }} · {{ s.nearestStar.ly.toFixed(1) }} ly
        </span>
        <span v-else>—</span>
      </div>
      <div class="gauge-head" style="justify-content: space-between;">
        <span>已探访</span>
        <span style="color: #7dffb0">{{ s.visited }}/{{ s.totalStars }} · 跃迁 {{ s.jumps }} 次</span>
      </div>
      <div class="warp-sky" v-if="s.gravity && s.gravity.a > 0.02" style="margin-top: 2px">
        引力 {{ s.gravity.a.toFixed(2) }} u/s² · {{ s.gravity.name }} {{ s.gravity.real.toFixed(2) }} m/s²
      </div>
      <div class="warp-sky" v-if="s.gravity && s.gravity.bound" style="margin-top: 2px; color: #8fe3ff">
        已捕获 · {{ s.gravity.name }} · 远地点 {{ s.gravity.apo.toFixed(2) }} R · 逃逸需 {{ s.gravity.vEsc.toFixed(1) }} u/s
      </div>
      <div class="warp-sky" v-else-if="s.gravity && s.gravity.a > 0.02" style="margin-top: 2px; color: #ffb36b">
        双曲线掠过 · 逃逸速度 {{ s.gravity.vEsc.toFixed(1) }} u/s
      </div>
      <div class="gauge-head" v-if="s.bh && s.bh.dist < 30000" style="margin-top: 8px; justify-content: space-between;">
        <span>人马座 A* · 银心</span>
        <span :style="{ color: s.bh.dist < s.bh.rs * 30 ? '#ffb36b' : '#c9b7ff' }">
          {{ (s.bh.dist / s.bh.rs).toFixed(1) }} rs
        </span>
      </div>
      <div class="warp-sky" v-if="s.bh && s.bh.dist < s.bh.rs * 45">
        视径 {{ Math.round(s.bh.shadow) }}u · τ ×{{ s.bh.dilation.toFixed(3) }}
      </div>
      <div class="warp-sky" v-if="s.bh && s.bh.dist < s.bh.rs * 22" style="color: #ff9a5c">
        ⚠ 潮汐梯度超限 · 请勿再靠近
      </div>
      <div class="gauge-head" v-if="s.ground && s.ground.altR < 0.42" style="margin-top: 8px; justify-content: space-between;">
        <span>近地 · {{ s.ground.name }}</span>
        <span style="color: #8fd3ff">高度 {{ Math.round(s.ground.alt) }} u</span>
      </div>
      <div class="warp-sky" v-if="s.ground && s.ground.altR < 0.42">
        LOD {{ s.ground.lod }} · {{ Math.round(s.ground.tris / 1000) }}k 面
        <span v-if="s.ground.life"> · 植被</span><span v-if="s.ground.sea"> · 海洋</span><span v-if="s.ground.land"> · 地形</span>
      </div>
      <div class="gauge" v-if="s.starSystem" style="margin-top: 8px;">
        <div class="gauge-head">
          <span>邻近星系 <b style="color: #8fd3ff">{{ s.starSystem.star }}</b></span>
          <span style="color: rgba(150,200,225,.55)">HIP {{ s.starSystem.hip }}</span>
        </div>
        <div class="warp-sky" v-for="b in s.starSystem.bodies" :key="b.name">
          <span :style="{ color: b.color }">●</span>
          {{ b.name }} · {{ b.type }} · {{ b.radiusKm }} km
          <template v-if="b.moons">· {{ b.moons }} 卫</template>
          <template v-if="b.ring"> · 环</template>
        </div>
      </div>
      <div class="gauge-head" v-if="s.sector" style="justify-content: space-between;">
        <span>星域</span>
        <span style="color: #ffd08a">{{ s.sector }}</span>
      </div>

      <!-- 空间向量库：全银河天体编目（LanceDB） -->
      <div class="gauge" v-if="s.spatial">
        <div class="gauge-head">
          <span>
            深空索引 <b style="color: #9d8cff">{{ s.spatial.engine }}</b>
            <span v-if="s.spatial.system" style="color: rgba(150,200,225,.6)"> · {{ s.spatial.system }}</span>
          </span>
          <span :style="{ color: s.spatial.mode === 'lancedb' ? '#7dffb0' : '#ffb14e' }">
            {{ s.spatial.mode === 'lancedb' ? (s.spatial.cached ? '缓存' : '已入库') : '离线' }}
          </span>
        </div>
        <div class="warp-sky">
          星系 {{ (s.spatial.systems || 0).toLocaleString() }} ·
          天体 {{ (s.spatial.bodies || 0).toLocaleString() }} ·
          查询 {{ s.spatial.queryMs || 0 }} ms
        </div>
        <div class="warp-sky" v-if="s.spatial.facets && s.spatial.facets.counts" style="color: rgba(150,200,225,.6)">
          行星 {{ s.spatial.facets.counts.planet || 0 }} · 卫星 {{ s.spatial.facets.counts.moon || 0 }} ·
          太阳系 {{ s.spatial.facets.counts.solar || 0 }} · 黑洞 {{ s.spatial.facets.counts.blackhole || 0 }} ·
          星云 {{ s.spatial.facets.counts.nebula || 0 }}
        </div>
        <div class="warp-sky" v-for="n in (s.spatial.nearest || []).slice(0, 3)" :key="n.id" style="line-height: 1.55">
          <span :style="{ color: n.color }">◆</span>
          {{ n.name }} · {{ n.ly.toFixed(1) }} ly · {{ n.planets }} 星
          <span v-if="n.visited" style="color: #7dffb0"> · 已探访</span>
        </div>
        <div class="warp-sky" v-for="b in (s.spatial.localBodies || []).slice(0, 2)" :key="b.name" style="color: rgba(170,215,240,.7)">
          ↳ {{ b.name }} · {{ fmtDist(b.dist) }}<span v-if="b.radiusKm"> · {{ b.radiusKm.toLocaleString() }} km</span>
        </div>
        <div class="warp-sky" v-if="s.spatial.scan" style="color: #b9e8ff">
          扫描「{{ s.spatial.scan.label }}」{{ s.spatial.scan.ms }} ms
          <template v-if="s.spatial.scan.target">
            → {{ s.spatial.scan.target.name }}
            <span v-if="s.spatial.scan.target.local"> · {{ fmtDist(s.spatial.scan.target.distance) }}</span>
            <span v-else-if="s.spatial.scan.target.ly"> · {{ s.spatial.scan.target.ly.toFixed(1) }} ly</span>
          </template>
        </div>
        <div class="warp-sky" v-if="s.spatial.viewError" style="color: #ff8a7a">
          {{ s.spatial.viewError }}
        </div>
      </div>
      <div class="gauge-head" style="margin-top: 9px;">
        <span>图形 / GPU</span>
        <span :style="{ color: s.gpu && s.gpu.software ? '#ff8a7a' : '#7dffb0' }">
          {{ s.gpu ? s.gpu.tier : '—' }}
        </span>
      </div>
      <div class="warp-sky" v-if="s.gpu" :style="{ color: s.gpu.software ? 'rgba(255,150,130,.8)' : 'rgba(160,220,240,.6)' }">
        {{ s.gpu.short }} · {{ s.gpu.ratio }}× · {{ s.gpu.fps }} fps
      </div>
      <div class="gauge-head" style="margin-top: 9px; justify-content: space-between;">
        <span>{{ s.camMode === 'cockpit' ? '驾驶舱视角' : '外部视角' }}</span>
        <span style="color: rgba(150,200,225,.45)">TAB 切换</span>
      </div>
    </div>

    <!-- 底部提示 -->
    <div class="key-hints">
      <span><b>W/S</b>节流阀</span>
      <span><b>A/D·鼠标</b>偏航</span>
      <span><b>Q/E</b>滚转</span>
      <span><b>SHIFT</b>加力</span>
      <span><b>C</b>巡航</span>
      <span><b>SPACE</b>跃迁</span>
      <span><b>H</b>设航向</span>
      <span><b>T</b>锁定目标</span>
      <span><b>R</b>采矿</span>
      <span><b>左键</b>开火</span>
      <span><b>M</b>星图</span>
      <span><b>N</b>深空扫描</span>
      <span><b>X</b>反推</span>
      <span><b>F</b>姿态辅助</span>
      <span><b>TAB</b>视角</span>
      <span><b>G</b>开发者模式</span>
    </div>

    <div class="lock-hint" v-if="!s.locked">
      <template v-if="s.lockFailed">指针锁定不可用 — 右键拖动转向 / 移动鼠标悬停转向</template>
      <template v-else>点击画面锁定鼠标 · 左键开火 · 不锁定也能用（鼠标悬停转向）</template>
    </div>

    <!-- 跃迁场：充能泛光 / 穿越白场 -->
    <div class="warp-veil" :class="{ transit: warp.phase === 'transit' }"
         :style="{ opacity: warpVeil }"></div>

    <!-- 热警告边框 -->
    <div class="heat-frame" :style="{ opacity: Math.max(0, (s.heat - 70) / 60) }"></div>
    <div class="heat-frame" v-if="s.cme > 0.1"
         :style="{ opacity: s.cme * 0.5, boxShadow: 'inset 0 0 180px rgba(255,160,60,0.75)' }"></div>

    <!-- 三维星图（M）：3D 场景由引擎直接渲染，这里只铺一层 UI -->
    <div v-if="map" class="starmap">
      <div class="sm-head">
        <div class="sm-title">三维星图 <span>/ GALAXY MAP</span></div>
        <div class="sm-sub">视距 {{ map.zoom }} · 燃料 {{ map.fuel === null ? '—' : (map.fuel === Infinity ? '∞' : Math.round(map.fuel) + '%') }} · 已探访 {{ s.visited }}/{{ s.totalStars }}</div>
      </div>

      <div class="sm-labels">
        <div v-for="l in map.labels" :key="l.name" class="sm-label"
             :style="{ left: l.x + '%', top: l.y + '%' }">
          <span class="dot"></span>{{ l.name }}<em>{{ l.sub || (l.ly.toFixed(1) + ' ly') }}</em>
        </div>
      </div>

      <div class="sm-side">
        <div class="label">目标 / TARGET</div>
        <template v-if="mapHover">
          <div class="sm-name" :style="{ color: mapHover.color }">{{ mapHover.name }}</div>
          <div class="sm-row">
            <span>{{ mapHover.kind === 'planet' ? '行星' : (mapHover.kind === 'sun' ? '幻象' : '恒星') }}</span>
            <span v-if="mapHover.hip">HIP {{ mapHover.hip }}</span>
            <span v-if="mapHover.visited" style="color:#7dffb0">已探访</span>
          </div>
          <div class="sm-row"><span>距离</span><span>{{ mapHover.kind === 'planet' ? mapHover.distAU.toFixed(3) + ' AU' : mapHover.distLy.toFixed(2) + ' ly' }}</span></div>
          <div class="sm-row" v-if="mapHover.kind === 'planet'">
            <span>行星</span><span>{{ mapHover.planets }} 目标 · 近地轨道投送</span>
          </div>
          <div class="sm-row" v-else-if="mapHover.kind === 'star'">
            <span>行星系</span><span>{{ mapHover.planets }} 颗（程序化）</span>
          </div>
          <div class="sm-row">
            <span>跃迁消耗</span>
            <span :style="{ color: (map.fuel !== Infinity && map.fuel < mapHover.fuel) ? '#ff6a6a' : '#7dffb0' }">
              {{ mapHover.fuel.toFixed(0) }}%
            </span>
          </div>
          <div class="sm-hint" v-if="mapHover.kind === 'sun'">太阳已不在星图上 —— 跃迁无法锁定</div>
          <div class="sm-actions" v-else>
            <button class="sm-btn" @click="$emit('map-jump')">跃 迁 · SPACE</button>
          </div>
          <div class="sm-hint" v-if="map.selected && map.selected.id === mapHover.id">再次点击该目标 = 直接跃迁</div>
        </template>
        <div v-else class="sm-empty">把鼠标移到恒星或行星上</div>
      </div>

      <div class="sm-foot">
        <span><b>拖动</b>旋转</span>
        <span><b>滚轮</b>缩放</span>
        <span><b>单击</b>选中</span>
        <span><b>SPACE</b>跃迁</span>
        <span><b>M / ESC</b>关闭</span>
      </div>
      <div class="sm-cross"></div>
    </div>
  </div>
</template>

<style scoped>
/* 星图打开时把飞行 HUD 全部让位（只留星图那一层 UI 和跃迁泛光） */
.hud.map-open > *:not(.starmap):not(.warp-veil) { display: none !important; }

.alert-enter-active, .alert-leave-active { transition: all 0.25s ease; }
.alert-enter-from, .alert-leave-to { opacity: 0; transform: translateY(-8px); }

/* ── 准星目标方括号 ─────────────────────────────────────────────── */
.aim-bracket {
  position: absolute;
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition: opacity .15s ease;
}
.aim-bracket i {
  display: block;
  width: 34px; height: 34px;
  margin: -17px 0 0 -17px;
  position: absolute; left: 0; top: 0;
  border: 1px solid rgba(140, 215, 255, .75);
  border-radius: 2px;
  box-shadow: 0 0 10px rgba(90, 180, 255, .25) inset;
  clip-path: polygon(0 0, 32% 0, 32% 4%, 4% 4%, 4% 32%, 0 32%,
                     0 100%, 0 68%, 4% 68%, 4% 96%, 32% 96%, 32% 100%,
                     100% 100%, 68% 100%, 68% 96%, 96% 96%, 96% 68%, 100% 68%,
                     100% 0, 100% 32%, 96% 32%, 96% 4%, 68% 4%, 68% 0);
}
.aim-bracket.locked i { border-color: rgba(125, 255, 176, .95); }
.aim-info {
  position: absolute;
  left: 26px; top: 20px;
  display: flex; flex-direction: column; gap: 1px;
  font-family: var(--mono);
  white-space: nowrap;
  text-shadow: 0 0 8px rgba(0, 0, 0, .85);
}
.aim-info b { font-size: 11px; letter-spacing: .16em; color: #eaf7ff; font-weight: 600; }
.aim-info span { font-size: 9px; letter-spacing: .12em; color: rgba(150, 205, 232, .8); }
.aim-info em { font-size: 8px; letter-spacing: .18em; color: rgba(111, 227, 255, .85); font-style: normal; }
.aim-bracket.locked .aim-info em { color: #7dffb0; }

/* ── 三维星图 ───────────────────────────────────────────────────── */
.starmap {
  position: absolute; inset: 0;
  pointer-events: none;
  font-family: var(--mono);
}
.sm-head {
  position: absolute; left: 34px; top: 26px;
}
.sm-title {
  font-size: 15px; letter-spacing: .3em; color: #dff3ff; font-weight: 500;
}
.sm-title span { color: rgba(120, 185, 215, .55); font-size: 10px; letter-spacing: .24em; }
.sm-sub {
  margin-top: 4px; font-size: 9px; letter-spacing: .18em;
  color: rgba(140, 195, 222, .65);
}
.sm-labels { position: absolute; inset: 0; }
.sm-label {
  position: absolute; transform: translate(-50%, -50%);
  font-size: 9px; letter-spacing: .12em; color: rgba(205, 232, 250, .8);
  white-space: nowrap; text-shadow: 0 0 8px rgba(0, 0, 0, .9);
}
.sm-label .dot {
  display: inline-block; width: 3px; height: 3px; margin-right: 5px;
  background: rgba(160, 220, 255, .9); border-radius: 50%; vertical-align: middle;
}
.sm-label em {
  font-style: normal; margin-left: 5px; color: rgba(120, 175, 205, .55); font-size: 8px;
}
.sm-side {
  position: absolute; right: 34px; top: 26px; width: 250px;
  background: linear-gradient(180deg, rgba(6, 20, 32, .82), rgba(4, 12, 20, .55));
  border: 1px solid rgba(111, 227, 255, .18);
  padding: 12px 14px 14px;
  pointer-events: auto;
  backdrop-filter: blur(6px);
}
.sm-name { font-size: 17px; letter-spacing: .06em; margin: 6px 0 8px; }
.sm-row {
  display: flex; justify-content: space-between; gap: 10px;
  font-size: 9px; letter-spacing: .12em; color: rgba(160, 205, 228, .75);
  margin: 3px 0;
}
.sm-row span:last-child { color: rgba(224, 242, 255, .92); }
.sm-hint {
  margin-top: 8px; font-size: 8px; letter-spacing: .14em; line-height: 1.5;
  color: rgba(255, 178, 120, .8);
}
.sm-actions { margin-top: 12px; }
.sm-btn {
  width: 100%; padding: 9px 0;
  font-family: var(--mono); font-size: 10px; letter-spacing: .28em;
  color: #04141c; background: linear-gradient(180deg, #8ff0c0, #57d8a0);
  border: none; cursor: pointer; font-weight: 600;
}
.sm-btn:hover { filter: brightness(1.12); }
.sm-empty { margin-top: 10px; font-size: 9px; letter-spacing: .14em; color: rgba(140,185,210,.5); }
.sm-foot {
  position: absolute; left: 50%; bottom: 26px; transform: translateX(-50%);
  display: flex; gap: 22px;
  font-size: 9px; letter-spacing: .16em; color: rgba(150, 200, 225, .55);
}
.sm-foot b { color: rgba(210, 238, 255, .95); font-weight: 600; margin-right: 4px; }
.sm-cross {
  position: absolute; left: 50%; top: 50%; width: 26px; height: 26px;
  margin: -13px 0 0 -13px;
  border: 1px solid rgba(111, 227, 255, .22);
  border-radius: 50%;
}
</style>