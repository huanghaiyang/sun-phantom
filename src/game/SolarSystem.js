import * as THREE from 'three'
import { AU, TAU, TIME_SCALE, clamp } from './constants.js'
import { PLANETS, stateAtEpoch, orbitLine } from './OrbitalMechanics.js'
import { planetTextureSet } from './PlanetTextures.js'
import {
  createPlanetMaterial, createCloudLayer, createAtmosphere, createRing, createSatellite, createHalo
} from './PlanetVisual.js'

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
  mercury: { color: 0x6b6257, strength: 0.20, power: 3.8 },
  venus: { color: 0xffd79a, strength: 0.70, power: 2.6 },
  earth: { color: 0x5aa7f0, strength: 0.80, power: 2.6 },
  mars: { color: 0xd8a37c, strength: 0.16, power: 3.6 },
  jupiter: { color: 0xe6c39a, strength: 0.38, power: 3.2 },
  saturn: { color: 0xf0dfb4, strength: 0.36, power: 3.3 },
  uranus: { color: 0x9fe8f0, strength: 0.50, power: 2.8 },
  neptune: { color: 0x6a9bf0, strength: 0.55, power: 2.7 }
}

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

export const EARTH_RADIUS_UNITS = VISUAL_RADIUS.earth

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
      const radius = VISUAL_RADIUS[p.id] || 80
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
        new THREE.SphereGeometry(radius, 128, 80),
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

      // 大气散射壳
      const atmoCfg = ATMO[p.id] || { color: 0x446688, strength: 0.6, power: 3 }
      const atmo = createAtmosphere(radius * 1.045, atmoCfg.color, {
        strength: atmoCfg.strength, power: atmoCfg.power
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

      // 轨道线
      const pts = orbitLine(p, 720)
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
        color: new THREE.Color(p.map),
        transparent: true,
        opacity: p.a > 6 ? 0.06 : 0.11,
        depthWrite: false
      }))
      this.group.add(line)

      const body = {
        data: p,
        holder,
        tilt,
        mesh,
        clouds,
        atmo,
        halo,
        ring,
        radius,
        dispRadius: radius,
        scaleK: 1,
        posAU: 0,
        spin: Math.random() * TAU,
        cloudSpin: Math.random() * TAU
      }
      this.bodies.push(body)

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

  /**
   * 逼近放大：真实地球半径 6371 km，在 1 AU = 1200 世界单位的标尺下只有 0.0055 单位，
   * 照真实比例摆进来什么也看不见。所以尺度分成两段：
   *   1) 常驻尺度 —— 行星之间、行星与恒星的相对大小照真实比例（第 9 轮已定）
   *   2) 逼近尺度 —— 玩家靠近到 9R 以内时，这颗行星连续长到 2.45R，
   *      到 2.45R 时表面几乎铺满视野（地球 300 → 735，视角约 145°），
   *      再配合拖拽感和大气壳，近距离就不会像一张贴纸。
   * 只放大「最近的那一颗」，避免地金相位对齐时两颗球体互相穿插。
   */
  updateApproach (shipPos, dt) {
    let nearest = null
    let nd = Infinity
    for (const b of this.bodies) {
      const d = shipPos.distanceTo(b.holder.position)
      if (d < nd) { nd = d; nearest = b }
    }
    for (const b of this.bodies) {
      let target = 1
      if (b === nearest) {
        const R = b.radius
        // d/R 从 9 降到 3 的区间内插值；3R 以内保持满值，表面固定在 2.45R，
        // 于是飞船被推到 2.57R 左右停住，不会出现"越靠越被挤出去"的震荡
        const t = clamp((9 - nd / R) / 6, 0, 1)
        const s = t * t * (3 - 2 * t)
        target = 1 + 1.45 * s
      }
      const k = 1 - Math.exp(-dt * 2.4)
      b.scaleK += (target - b.scaleK) * k
      b.holder.scale.setScalar(b.scaleK)
      b.dispRadius = b.radius * b.scaleK

      // 光晕是加性混合的大 Sprite，机位进到光晕里面会把整屏刷成灰雾，
      // 所以越贴近行星，外晕越淡
      if (b.halo) {
        const alt = nd / Math.max(b.dispRadius, 1)
        const fade = clamp((alt - 1.05) / 2.6, 0.04, 1)
        b.halo.material.opacity = (b.halo.userData.strength || 0.3) * fade
      }
    }
  }

  /** 行星表面：返回穿透信息，交给 Game 推出去（用放大后的实际半径） */
  surface (pos, shipRadius = 3.4) {
    let best = null
    for (const b of this.bodies) {
      const c = b.holder.position
      const dx = pos.x - c.x, dy = pos.y - c.y, dz = pos.z - c.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      // 地表挡板放在云层之外（1.022R）：贴着球面停会被云壳整个糊住，
      // 玩家看到的是一整屏灰雾而不是星球
      const rr = b.dispRadius * 1.022 + shipRadius
      if (d >= rr) continue
      const depth = rr - d
      if (best && depth <= best.depth) continue
      const inv = d > 1e-4 ? 1 / d : 0
      best = {
        body: b,
        name: b.data.name,
        depth,
        normal: d > 1e-4
          ? new THREE.Vector3(dx * inv, dy * inv, dz * inv)
          : new THREE.Vector3(0, 1, 0)
      }
    }
    return best
  }

  update (days, dt) {
    this.elapsed += dt
    for (const b of this.bodies) {
      const pos = stateAtEpoch(b.data, days)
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