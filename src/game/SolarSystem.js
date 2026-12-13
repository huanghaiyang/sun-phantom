import * as THREE from 'three'
import { AU, TAU, TIME_SCALE, clamp, UNITS_PER_KM } from './constants.js'
import { PLANETS, stateAtEpoch, orbitLine } from './OrbitalMechanics.js'
import { planetTextureSet } from './PlanetTextures.js'
import { atmoSpec, rgbOf } from './AtmoData.js'
import { terrainNoise } from './jsNoise.js'
import {
  createPlanetMaterial, createCloudLayer, createAtmosphere, createRing, createSatellite, createHalo
} from './PlanetVisual.js'

// 真实表面重力（m/s²，NASA 行星事实表），按 1 u ≈ 4.6875 m 换成 u/s²。
// 地球 9.807 m/s² → 2.092 u/s²，μ = 3.87e12 u³/s²，3.2R 圆轨道速度 ≈ 943 u/s。
const G_REAL = {
  mercury: 3.70, venus: 8.87, earth: 9.807, mars: 3.71,
  jupiter: 24.79, saturn: 10.44, uranus: 8.69, neptune: 11.15
}
const G_SURF_EARTH = 9.807 * UNITS_PER_KM / 1000   // 9.807 m/s² → u/s²

/**
 * 视觉半径：真实比例下地球只有 1.3 个世界单位（比飞船还小），
 * 这里以「地球 = 1」的真实半径比做基准，只对气态巨行星做压缩：
 *   水星 .383 / 金星 .949 / 地球 1 / 火星 .532 / 木星 3.7 / 土星 3.13 / 天王星 1.43 / 海王星 1.4
 * 岩质行星保持真实相对大小，气态行星按 1/3 压缩（否则木星会吞掉自己的轨道）。
 * 地球从 128 提到 300：飞船（约 6.5 单位）对地球直径从 1:39 变成 1:92，贴近时行星才真的"压"下来。
 */
const VISUAL_RADIUS = {
  mercury: 115,
  venus: 285,
  earth: 300,
  mars: 160,
  jupiter: 1110,
  saturn: 940,
  uranus: 430,
  neptune: 420
}

const AXIAL_TILT = {
  mercury: 0.03,
  venus: 177.4,
  earth: 23.44,
  mars: 25.19,
  jupiter: 3.13,
  saturn: 26.73,
  uranus: 97.77,
  neptune: 28.32
}

const ATMO = {
  mercury: { color: 0x6b6257, strength: 0.20, power: 3.8, h: 0.012, density: 0.10 },
  venus: { color: 0xffd79a, strength: 0.70, power: 2.6, h: 0.105, density: 2.30 },
  earth: { color: 0x5aa7f0, strength: 0.80, power: 2.6, h: 0.062, density: 1.00 },
  mars: { color: 0xd8a37c, strength: 0.16, power: 3.6, h: 0.028, density: 0.42 },
  jupiter: { color: 0xe6c39a, strength: 0.38, power: 3.2, h: 0.055, density: 1.60 },
  saturn: { color: 0xf0dfb4, strength: 0.36, power: 3.3, h: 0.055, density: 1.50 },
  uranus: { color: 0x9fe8f0, strength: 0.50, power: 2.8, h: 0.050, density: 1.30 },
  neptune: { color: 0x6a9bf0, strength: 0.55, power: 2.7, h: 0.050, density: 1.30 }
}

/**
 * 地表配方：只有岩质行星有地形层（气态行星没有"地面"这个概念）。
 *   amp    —— 起伏幅度（占半径比例），地球 5.5% → 视觉上约 40 单位的高差
 *   sea    —— 海平面（归一化高度），-9 表示没有海
 *   extent —— 地形补丁的半径（占半径比例）
 *   fog    —— 大气能见度系数，越大雾越近
 * 配色不是随便挑的：sand/grass/forest/rock/snow 从低到高排，靠高度 + 坡度 + 纬度混合。
 */
const SURFACE = {
  mercury: {
    amp: 0.075, sea: -9, extent: 0.62, seg: 150, life: 0, trees: 0, rocks: 1600, atmoTop: 0.014,
    water: 0x000000, shallow: 0x000000, sand: 0x9a9188, grass: 0x827b74, forest: 0x746e68,
    rock: 0x53504c, snow: 0xd6d8dc, leaf: 0x000000, leaf2: 0x000000,
    haze: 0xb3aca1, skyZenith: 0x07090f, skyHorizon: 0x3b3a40, fog: 0.0015, snowLine: 0.66
  },
  venus: {
    amp: 0.032, sea: -9, extent: 0.62, seg: 150, life: 0, trees: 0, rocks: 900, atmoTop: 0.105,
    water: 0x000000, shallow: 0x000000, sand: 0xdcbf86, grass: 0xc9a866, forest: 0xbb9459,
    rock: 0x9a7d4f, snow: 0xf2e6c2, leaf: 0x000000, leaf2: 0x000000,
    haze: 0xe8cd94, skyZenith: 0x7d6236, skyHorizon: 0xe9d3a4, fog: 0.0032, snowLine: 0.80
  },
  earth: {
    amp: 0.055, sea: 0.02, extent: 0.62, seg: 160, life: 1, trees: 5200, rocks: 1400, atmoTop: 0.062,
    water: 0x0b2d52, shallow: 0x17607d, sand: 0xb8a074, grass: 0x3f6b2f, forest: 0x21451e,
    rock: 0x6b6259, snow: 0xf2f6fa, leaf: 0x2f6329, leaf2: 0x4a7c31,
    haze: 0x9dc4e6, skyZenith: 0x1f4f8c, skyHorizon: 0x9fbdd8, fog: 0.0016, snowLine: 0.52
  },
  mars: {
    amp: 0.072, sea: -9, extent: 0.62, seg: 150, life: 0, trees: 0, rocks: 1800, atmoTop: 0.028,
    water: 0x000000, shallow: 0x000000, sand: 0xb98254, grass: 0xa06a41, forest: 0x8c5a37,
    rock: 0x6e4530, snow: 0xe8e2da, leaf: 0x000000, leaf2: 0x000000,
    haze: 0xd9a882, skyZenith: 0x241a12, skyHorizon: 0xbb8d66, fog: 0.0015, snowLine: 0.58
  }
}

/** LOD 分级：球体细分档位 + 该档是否开云 / 大气 / 光晕 */
const LOD_SEG = [
  [32, 18], [64, 38], [128, 72], [192, 110]
]

/** 表面细节噪声的采样尺度（物体空间），气态行星按纬向压扁做出条纹 */
const DETAIL = {
  mercury: { scale: [0.32, 0.32, 0.32], gain: 0.34, bump: 1.5 },
  venus: { scale: [0.06, 0.24, 0.06], gain: 0.08, bump: 0.0 },
  earth: { scale: [0.26, 0.26, 0.26], gain: 0.52, bump: 2.3 },
  mars: { scale: [0.24, 0.24, 0.24], gain: 0.28, bump: 1.6 },
  jupiter: { scale: [0.03, 0.18, 0.03], gain: 0.0, bump: 0.0 },
  saturn: { scale: [0.025, 0.16, 0.025], gain: 0.0, bump: 0.0 },
  uranus: { scale: [0.02, 0.09, 0.02], gain: 0.0, bump: 0.0 },
  neptune: { scale: [0.022, 0.11, 0.022], gain: 0.0, bump: 0.0 }
}

/** 云层只给有浓密大气的行星 */
const CLOUDS = { earth: 1.014, venus: 1.006 }

export const EARTH_RADIUS_UNITS = 6371 * UNITS_PER_KM

export class SolarSystem {
  constructor (scene) {
    this.scene = scene
    this.group = new THREE.Group()
    scene.add(this.group)
    this.bodies = []
    this.tmpSun = new THREE.Vector3(0, 0, 0)
    this.elapsed = 0

    const tex = planetTextureSet()

    for (const p of PLANETS) {
      const radius = p.radiusKm * UNITS_PER_KM   // 真实半径，无视觉放大
      const holder = new THREE.Group()
      holder.name = p.id
      this.group.add(holder)

      const tilt = new THREE.Group()
      tilt.rotation.z = THREE.MathUtils.degToRad(AXIAL_TILT[p.id] ?? 0)
      holder.add(tilt)

      const set = tex[p.id] || {}
      const isGas = p.radiusKm > 20000
      const det = DETAIL[p.id] || { scale: [0.09, 0.09, 0.09], gain: 0.25, bump: 1.0 }
      // 细节噪声在 shader 里按物体空间坐标采样：坐标过大会让 snoise 精度崩掉，
      // 出现直边平台状的块面。这里统一把采样尺度缩放到「半径归一化」的量级。
      const dk = (12 / radius) / 0.26
      const dScale = det.scale.map(v => v * dk)
      const material = createPlanetMaterial({
        map: set.map,
        normalMap: set.normal || null,
        specMap: set.spec || null,
        nightMap: set.night || null,
        cloudMap: set.clouds || null,
        res: set.res || [512, 256],
        atmoColor: ATMO[p.id]?.color ?? 0x4c6f9c,
        nightGain: p.id === 'earth' ? 0.85 : 0,
        specGain: p.id === 'earth' ? 0.7 : 0,
        bumpScale: p.id === 'earth' ? 1.0 : isGas ? 0.0 : 0.95,
        detailScale: dScale,
        detailGain: det.gain,
        detailBump: det.bump
      })

      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, LOD_SEG[2][0], LOD_SEG[2][1]),
        material
      )
      mesh.name = p.id
      tilt.add(mesh)

      // 云层
      let clouds = null
      if (CLOUDS[p.id] && set.clouds) {
        clouds = createCloudLayer(radius * CLOUDS[p.id], set.clouds, {
          opacity: 0.62,
          detailScale: 13 / radius
        })
        tilt.add(clouds)
      }

      // 大气散射壳：厚度按真实比例给（地球 6% R，金星 10% R），
      // 它同时是"视线穿越大气的光程"的几何边界，所以不能随便设成 1.045
      const atmoCfg = ATMO[p.id] || { color: 0x446688, strength: 0.6, power: 3, h: 0.05, density: 1 }
      const physical = atmoSpec(p.id)
      // 壳的可视厚度取 3.3 个标高：密度剖面把 0..topKm 线性映射到整个壳，
      // 因此壳太厚会显得稀薄、太薄会糊成一层硬边。没有物理数据时用旧表。
      const shellH = physical
        ? clamp((physical.scaleHeightKm * 3.3) / Math.max(p.radiusKm, 1), 0.012, 0.22)
        : atmoCfg.h
      const atmo = createAtmosphere(radius * (1 + shellH), physical ? rgbOf(physical.skyRGB) : atmoCfg.color, {
        strength: atmoCfg.strength, power: atmoCfg.power, density: atmoCfg.density,
        planetRadius: radius, physical
      })
      holder.add(atmo)

      // 外晕：球轮廓外的一圈柔光，让行星"有厚度"，不再是贴在星空上的圆片
      const halo = createHalo(radius, atmoCfg.color, {
        strength: p.id === 'earth' || p.id === 'jupiter' || p.id === 'saturn' ? 0.38 : 0.28,
        scale: 1.30
      })
      holder.add(halo)

      // 环系统
      let ring = null
      if (p.ring) {
        ring = createRing(radius * 1.34, radius * 2.32, tex.ring, { opacity: 0.72, planetRadius: radius })
        tilt.add(ring)
      }

      // 轨道线：默认关闭。真实尺度下这些椭圆会横穿整片天空，
// 远远看着就是屏幕上莫名其妙的一根白线（之前的"线框 bug"）。
      // G 键随时开关，当导航参考用。
      const pts = orbitLine(p, 720)
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
        color: new THREE.Color(p.map),
        transparent: true,
        opacity: p.a > 6 ? 0.06 : 0.11,
        depthWrite: false
      }))
      line.visible = false
      this.group.add(line)

      const body = {
        data: p,
        holder,
        tilt,
        mesh,
        clouds,
        atmo,
        atmoH: atmoCfg.h,
        halo,
        ring,
        orbitLine: line,
        radius,
        dispRadius: radius,
        groundR: radius,
        scaleK: 1,
        lod: 2,
        posAU: 0,
        terrainCfg: SURFACE[p.id] || null,
        spin: Math.random() * TAU,
        cloudSpin: Math.random() * TAU,
        // 重力：μ = g₀·R²。用视觉半径算，所以挡板、地表高度与引力用的是同一把尺子。
        gSurf: G_SURF_EARTH * (G_REAL[p.id] || 1) / 9.807,
        gReal: G_REAL[p.id] || 9.807,
        mu: 0
      }
      this.bodies.push(body)
      body.mu = body.gSurf * radius * radius

      // 地球：地月系统 + 近地轨道卫星群
      if (p.id === 'earth') this.buildEarthOrbit(body, tex, radius)
    }
  }

  buildEarthOrbit (earth, tex, radius) {
    // 月球
    const moonHolder = new THREE.Group()
    moonHolder.name = 'moon-holder'
    earth.holder.add(moonHolder)
    const moonTilt = new THREE.Group()
    moonTilt.rotation.x = THREE.MathUtils.degToRad(12.5)
    moonHolder.add(moonTilt)

    const moonMat = createPlanetMaterial({
      map: tex.moon.map,
      normalMap: tex.moon.normal,
      res: tex.moon.res,
      atmoColor: 0x9aa0a8,
      bumpScale: 0.9
    })
    const moonRadius = radius * 0.27
    const moon = new THREE.Mesh(new THREE.SphereGeometry(moonRadius, 64, 40), moonMat)
    moon.position.set(radius * 3.6, 0, 0)
    moonTilt.add(moon)
    earth.moon = {
      mesh: moon,
      holder: moonHolder,
      tilt: moonTilt,
      radius: moonRadius,
      angle: Math.random() * TAU
    }

    // 近地轨道卫星
    earth.satellites = []
    for (let i = 0; i < 9; i++) {
      const orbitR = radius * (1.16 + Math.random() * 0.55)
      const pivot = new THREE.Group()
      pivot.rotation.x = (Math.random() - 0.5) * 1.2
      pivot.rotation.z = (Math.random() - 0.5) * 1.2
      earth.holder.add(pivot)

      const sat = createSatellite(1.0 + Math.random() * 0.5)
      sat.position.set(orbitR, 0, 0)
      sat.rotation.y = Math.random() * TAU
      pivot.add(sat)

      earth.satellites.push({
        sat,
        pivot,
        orbitR,
        speed: 0.028 + Math.random() * 0.062,
        phase: Math.random() * TAU,
        blink: Math.random() * TAU
      })
    }
  }

  setSunDirection (b, sunPos) {
    const dir = this.tmpSun.copy(sunPos).sub(b.holder.position)
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0)
    dir.normalize()
    b.mesh.material.uniforms.uSunDir.value.copy(dir)
    if (b.clouds) b.clouds.material.uniforms.uSunDir.value.copy(dir)
    b.atmo.material.uniforms.uSunDir.value.copy(dir)
    if (b.ring) b.ring.material.uniforms.uSunDir.value.copy(dir)
    if (b.moon) b.moon.mesh.material.uniforms.uSunDir.value.copy(dir)
  }

  /** 按档位取球体几何（懒加载：只有真的飞到那一档才建） */
  lodGeometry (b, tier) {
    if (!b._geos) b._geos = []
    if (!b._geos[tier]) {
      const s = LOD_SEG[tier]
      b._geos[tier] = new THREE.SphereGeometry(b.radius, s[0], s[1])
    }
    return b._geos[tier]
  }

  setLod (b, tier) {
    if (b.lod === tier) return
    b.lod = tier
    b.mesh.geometry = this.lodGeometry(b, tier)
    // 远景档位把吃像素的东西关掉：这个距离上行星只有几十个像素，
    // 云壳和光晕加起来反而比球本身还贵
    if (b.clouds) b.clouds.visible = tier >= 1
    b.atmo.visible = tier >= 1
    if (b.halo) b.halo.visible = tier <= 2
    if (b.ring) b.ring.visible = tier >= 1
  }

  /**
   * 每颗星的距离 / LOD / 逼近生长 / 地面高度，都在这一个函数里算完。
   *
   * 逼近生长：真实地球半径 6371 km，在 1 AU = 1200 世界单位的标尺下只有 0.0055 单位，
   * 照真实比例摆进来什么也看不见。所以尺度分成两段：
   *   1) 常驻尺度 —— 行星之间、行星与恒星的相对大小照真实比例
   *   2) 逼近尺度 —— 玩家靠近到 12R 以内时，这颗行星连续长到 2.45R
   * 真正让行星"变大"的不是这个系数，而是**能贴到地表**：
   * 挡板从 1.022R 挪到地形高度上以后，视角可以从"看一整个球"变成"贴地飞"，
   * 那时行星占满整个屏幕、地平线自己弯下去。
   * 只放大「最近的那一颗」，避免地金相位对齐时两颗球体互相穿插。
   */
  /** 轨道线开关（默认关）：真实尺度下这些椭圆会横穿天空，像一根莫名其妙的线 */
  toggleOrbits () {
    this.orbitVisible = !this.orbitVisible
    for (const b of this.bodies) if (b.orbitLine) b.orbitLine.visible = this.orbitVisible
    return this.orbitVisible
  }

  updateApproach (shipPos, dt) {
    let nearest = null
    let nd = Infinity
    let nrel = Infinity
    for (const b of this.bodies) {
      const d = shipPos.distanceTo(b.holder.position)
      b._dist = d
      // 按「离表面多远 / 自身半径」选，不按绝对距离 ——
      // 否则地球旁边的月球会把"最近天体"抢走，地球就永远长不起来。
      const rel = d / Math.max(b.radius, 1)
      if (rel < nrel) { nrel = rel; nd = d; nearest = b }
    }
    for (const b of this.bodies) {
      // 真实比例：不再做任何视觉放大。飞船靠近时星球变大，纯粹来自透视与几何。
      const target = 1
      const k = 1 - Math.exp(-dt * 2.4)
      b.scaleK += (target - b.scaleK) * k
      b.holder.scale.setScalar(b.scaleK)
      b.dispRadius = b.radius * b.scaleK

      // ── LOD ────────────────────────────────────────────────────────
      const dr = b._dist / Math.max(b.dispRadius, 1)
      // 带回差的档位机：只跨过 8% 的带宽才换档，避免在阈值上疯狂抖
      let tier = b.lod
      if (tier === 0 && dr < 15.0) tier = 1
      else if (tier === 1 && dr < 5.4) tier = 2
      else if (tier === 1 && dr > 17.0) tier = 0
      else if (tier === 2 && dr < 1.75) tier = 3
      else if (tier === 2 && dr > 6.4) tier = 1
      else if (tier === 3 && dr > 2.0) tier = 2
      this.setLod(b, tier)

      // 大气壳的真实世界半径跟着生长
      const au = b.atmo.material.uniforms
      au.uCenter.value.copy(b.holder.position)
      au.uPlanetR.value = b.dispRadius
      au.uAtmoR.value = b.dispRadius * (1 + (b.atmoH || 0.05))

      // 进到壳里面还画这层球 = 整屏白雾（射线从内部出发，光程是整条弦）。
      // 真实尺度下半径 1.36e6，1.5R 处的光程已经长到让 raymarch 精度崩掉（整屏噪点），
      // 所以贴到 1.75R 以内就把这层让给地表天空穹顶。
      const insideAtmo = nd < b.dispRadius * 1.75
      b.atmo.visible = tier >= 1 && !insideAtmo

      // 云壳在 1.012R（约 76 km 高），低轨时它会占满整个视野变成一张白毯。
      // 越贴近越薄，让地表/大陆透出来 —— 相当于"钻进了云层底部"。
      if (b.clouds) {
        if (b.cloudBase === undefined) b.cloudBase = b.clouds.material.uniforms.uOpacity.value
        const cr = nd / Math.max(b.dispRadius, 1)
        const cfade = clamp((cr - 1.06) / 0.39, 0.16, 1)
        b.clouds.material.uniforms.uOpacity.value = b.cloudBase * cfade
      }

      // 光晕是加性混合的大 Sprite，机位进到光晕里面会把整屏刷成灰雾，
      // 所以越贴近行星，外晕越淡
      if (b.halo) {
        const alt = nd / Math.max(b.dispRadius, 1)
        const fade = clamp((alt - 1.05) / 2.6, 0.04, 1)
        b.halo.material.opacity = (b.halo.userData.strength || 0.3) * fade
      }
    }

    // ── 地面高度（只算最近的一颗：飞船只可能踩在它上面）──────────────
    for (const b of this.bodies) {
      if (b !== nearest || !b.terrainCfg) {
        b.groundR = b.dispRadius
        continue
      }
      const cfg = b.terrainCfg
      this._inv = this._inv || new THREE.Matrix4()
      this._p = this._p || new THREE.Vector3()
      // 世界坐标 → 行星局部（已经除掉 scaleK，回到未缩放半径）
      this._inv.copy(b.tilt.matrixWorld).invert()
      this._p.copy(shipPos).applyMatrix4(this._inv)
      const R = b.radius
      if (this._p.lengthSq() < 1e-6) this._p.set(0, R, 0)
      this._p.normalize().multiplyScalar(R)
      const hn = terrainNoise(this._p.x, this._p.y, this._p.z, R)
      const h = Math.max(hn, cfg.sea) * R * cfg.amp
      b.groundR = (R + h) * b.scaleK
      b.groundH = hn
    }
  }

  /**
   * 行星表面：用**地形高度**而不是球面半径做挡板。
   * 以前挡在 1.022R（云层外），所以永远只能"看着"一颗球；
   * 现在贴着山脊 3.4 单位就能擦过去，行星才会真的占满视野。
   */
  surface (pos, shipRadius = 3.4) {
    let best = null
    for (const b of this.bodies) {
      const c = b.holder.position
      const dx = pos.x - c.x, dy = pos.y - c.y, dz = pos.z - c.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      // 有地形的行星不能贴着"脚下这一点的高度"飞：
      // 48 单位以外可能还立着一座山，挡板必须留出山体的余量，否则飞船会直接钻进山脊里
      const relief = b.terrainCfg ? b.terrainCfg.amp * b.radius * b.scaleK * 0.45 : 0
      const rr = (b.groundR || b.dispRadius) + shipRadius + relief
      if (d >= rr) continue
      const depth = rr - d
      if (best && depth <= best.depth) continue
      const inv = d > 1e-4 ? 1 / d : 0
      best = {
        body: b,
        name: b.data.name,
        depth,
        alt: d - (b.groundR || b.dispRadius),
        normal: d > 1e-4
          ? new THREE.Vector3(dx * inv, dy * inv, dz * inv)
          : new THREE.Vector3(0, 1, 0)
      }
    }
    return best
  }

  /**
   * 真实引力场：每颗行星按 μ = g₀·R² 给出 1/r² 加速度，叠加后返回合矢量与主导天体。
   * 近地轨道的圆轨道速度 ≈ √(μ/r) ≈ 11 u/s，逃逸速度 ≈ 15 u/s ——
   * 也就是说关掉推进真的会掉下去，而 95 u/s 的极速能轻松甩开。
   */
  gravityAt (pos, out) {
    out.set(0, 0, 0)
    let bestA = 0
    let best = null
    for (const b of this.bodies) {
      const c = b.holder.position
      const dx = c.x - pos.x, dy = c.y - pos.y, dz = c.z - pos.z
      const d2 = dx * dx + dy * dy + dz * dz
      const R = b.dispRadius || b.radius
      if (d2 > R * R * 160 || d2 < 1e-6) continue
      const d = Math.sqrt(d2)
      const a = Math.min(b.mu / Math.max(d2, R * R * 0.16), 8)
      out.x += (dx / d) * a
      out.y += (dy / d) * a
      out.z += (dz / d) * a
      if (a > bestA) { bestA = a; best = b }
    }
    return { a: bestA, body: best, total: out.length() }
  }

  /**
   * 局部参考系：靠近某颗行星时，把它的轨道速度当成"地面在动"。
   * k 在 2.2R 内为 1、5.5R 外为 0，中间平滑过渡 —— 相当于飞船挂进了行星的坐标系。
   */
  localFrame (pos, out) {
    let best = null
    let bestR = 1e9
    for (const b of this.bodies) {
      const R = b.dispRadius || b.radius
      const d = pos.distanceTo(b.holder.position) / R
      if (d < bestR) { bestR = d; best = b }
    }
    if (!best || !best.vel) { out.set(0, 0, 0); return 0 }
    const t = clamp((bestR - 12) / 8, 0, 1)
    const k = 1 - t * t * (3 - 2 * t)
    out.copy(best.vel).multiplyScalar(k)
    return k
  }

  update (days, dt) {
    this.elapsed += dt
    for (const b of this.bodies) {
      const pos = stateAtEpoch(b.data, days)
      // 行星自身速度：给飞船搭一个"随行星一起动"的参考系。
      // 不然以 5.8 天/秒的时间流速，地球以 120 u/s 沿轨道跑，而飞船极速才 95 u/s ——
      // 根本追不上，更不可能绕它转。
      if (b.prevPos) {
        b.vel = b.vel || new THREE.Vector3()
        b.vel.copy(pos).sub(b.prevPos).multiplyScalar(dt > 1e-5 ? 1 / dt : 0)
      } else {
        b.prevPos = pos.clone()
        b.vel = new THREE.Vector3()
      }
      b.prevPos.copy(pos)
      b.holder.position.copy(pos)
      b.posAU = pos.length() / AU

      // 自转：按真实自转周期排序，但套一个视觉减速系数。
      // 原来 0.02 让地球 8.6 秒转一圈（地面像在飞奔），现在 0.0025 → 约 69 秒一圈，
      // 木星约 35 秒、金星约 3 小时（几乎不动），相对快慢仍忠于真实数据。
      const spinRate = (TAU / (Math.abs(b.data.day) * 86400)) * TIME_SCALE * 0.0025
      b.spin += spinRate * dt * Math.sign(b.data.day)
      b.mesh.rotation.y = b.spin
      if (b.clouds) {
        b.cloudSpin += spinRate * dt * 1.18
        b.clouds.rotation.y = b.cloudSpin
      }

      this.setSunDirection(b, this.tmpSun.set(0, 0, 0))

      // 环阴影：行星中心的世界坐标（环上背光的一段由球体压暗）
      if (b.ring) b.ring.material.uniforms.uPlanetCenter.value.copy(b.holder.position)

      // 地月系统
      if (b.moon) {
        b.moon.angle += dt * 0.024
        const a = b.moon.angle
        const R = b.radius * 3.6
        b.moon.mesh.position.set(Math.cos(a) * R, 0, Math.sin(a) * R)
        b.moon.mesh.rotation.y = a
      }
      if (b.satellites) {
        for (const s of b.satellites) {
          s.phase += s.speed * dt
          s.sat.position.set(Math.cos(s.phase) * s.orbitR, 0, Math.sin(s.phase) * s.orbitR)
          s.sat.rotation.y += dt * 0.4
          const blink = 0.5 + 0.5 * Math.sin(this.elapsed * 3.4 + s.blink)
          const beacon = s.sat.userData.beacon
          if (beacon) {
            beacon.material.opacity = 0.18 + blink * 0.5
            beacon.scale.setScalar(2.4 + blink * 2.2)
          }
        }
      }
    }
  }

  /** 供 HUD 地图使用：日心黄道坐标 (AU) */
  snapshot (shipPos, phantomPos) {
    return {
      planets: this.bodies.map(b => ({
        name: b.data.name,
        color: '#' + new THREE.Color(b.data.map).getHexString(),
        x: b.holder.position.x / AU,
        z: b.holder.position.z / AU,
        r: b.posAU
      })),
      ship: { x: shipPos.x / AU, z: shipPos.z / AU },
      // 星图上不该存在的那个点
      phantom: phantomPos ? { x: phantomPos.x / AU, z: phantomPos.z / AU } : null
    }
  }
}
