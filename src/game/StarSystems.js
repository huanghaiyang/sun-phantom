import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'
import { TAU, clamp, LY } from './constants.js'
import { createAtmosphere, createRing } from './PlanetVisual.js'

/**
 * 星表行星系：在 NASA/Hipparcos 的真实恒星坐标之上，给每颗具名恒星生成
 * 一套「只属于它」的行星与卫星。
 *
 * 为什么不用 PlanetTextures 那套 Canvas 贴图：
 * 那是给太阳系八颗行星一次性烘的（全系 ~2.7s）。22 颗恒星 × 5 颗行星 × 每张图
 * 都要几十毫秒，飞到哪儿烘到哪儿会直接卡死。这里改成 GPU 程序化着色：
 * 种子来自 HIP 编号，表面由 3D simplex fbm 现算 —— 零贴图、零加载、
 * 而且同一颗星每次看到的纹路完全一致。
 */

const ROMAN = ['b', 'c', 'd', 'e', 'f', 'g']

const PLANET_VERT = /* glsl */`
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vW;
  void main () {
    vObj = normalize(position);
    vN = normalize(normalMatrix * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const PLANET_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vW;
  uniform vec3 uSunDir;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform vec3 uColC;
  uniform vec3 uAtmo;
  uniform vec3 uStarColor;
  uniform float uSeed;
  uniform float uGas;
  uniform float uIce;
  uniform float uRough;

  ${NOISE_GLSL}

  float fbm3 (vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  void main () {
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vW);
    vec3 L = normalize(uSunDir);
    vec3 p = vObj * 2.2 + uSeed * vec3(13.1, 7.7, 3.3);
    float h = fbm3(p);
    vec3 base;

    if (uGas > 0.5) {
      // 气态：纬向条带 + 涡旋，颜色按纬度错位
      float lat = vObj.y;
      float warp = fbm3(vec3(p.x * 0.5, p.y * 3.4, p.z * 0.5)) * 0.55;
      float bands = sin(lat * 11.0 + warp * 3.0) * 0.5 + 0.5;
      float fine = fbm3(vec3(p.x * 0.9, (lat + warp * 0.2) * 9.0, p.z * 0.9)) * 0.5 + 0.5;
      base = mix(uColA, uColB, smoothstep(0.15, 0.85, bands));
      base = mix(base, uColC, smoothstep(0.45, 0.95, fine) * 0.7);
    } else {
      float elev = h * 0.5 + 0.5;
      base = mix(uColA, uColB, smoothstep(0.32, 0.78, elev));
      base = mix(base, uColC, smoothstep(0.62, 0.95, fbm3(p * 2.7 + 9.1) * 0.5 + 0.5) * 0.75);
      // 极冠
      float polar = smoothstep(0.70, 0.94, abs(vObj.y) + h * 0.10);
      base = mix(base, vec3(0.90, 0.95, 1.0), polar * uIce);
      // 高地/低地的亮度差
      base *= 0.80 + 0.42 * elev;
    }

    float ndl = dot(N, L);
    float diff = max(ndl, 0.0);
    float day = smoothstep(-0.18, 0.34, ndl);
    vec3 col = base * uStarColor * (0.085 + 1.05 * pow(diff, 0.9));
    col += base * vec3(0.010, 0.014, 0.026);      // 星光补光，夜面不死黑
    // 晨昏线暖散射
    col += base * uAtmo * smoothstep(0.25, -0.06, diff) * 0.30 * day;
    // 大气边缘
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += uAtmo * fres * (0.20 + 0.8 * day) * (0.45 + uRough * 0.4);
    col *= 0.90 + 0.10 * pow(max(dot(N, V), 0.0), 0.35);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

function mulberry32 (seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeMaterial (spec) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uColA: { value: new THREE.Color(spec.colA) },
      uColB: { value: new THREE.Color(spec.colB) },
      uColC: { value: new THREE.Color(spec.colC) },
      uAtmo: { value: new THREE.Color(spec.atmo) },
      uStarColor: { value: new THREE.Color(spec.starColor) },
      uSeed: { value: spec.seed },
      uGas: { value: spec.gas ? 1 : 0 },
      uIce: { value: spec.ice },
      uRough: { value: spec.rough }
    },
    vertexShader: PLANET_VERT,
    fragmentShader: PLANET_FRAG
  })
}

function ringTexture () {
  const W = 256
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = 8
  const ctx = cv.getContext('2d')
  ctx.clearRect(0, 0, W, 8)
  for (let x = 0; x < W; x++) {
    const t = x / W
    // 几条浓淡不同的环缝
    const a = 0.55 + 0.45 * Math.sin(t * 42 + Math.sin(t * 11) * 2)
    const gap = Math.min(1, Math.abs(Math.sin(t * 7.3)) * 6)
    const alpha = clamp(a * gap * 0.75, 0.02, 0.85)
    const g = 190 + Math.sin(t * 25) * 40
    ctx.fillStyle = `rgba(${g},${g * 0.94},${g * 0.82},${alpha})`
    ctx.fillRect(x, 0, 1, 8)
  }
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export class StarSystems {
  constructor (scene, stars) {
    this.scene = scene
    this.stars = stars
    this.specs = new Map()
    this.built = new Map()      // starId -> { group, planets, star }
    this.order = []
    this.ringTex = null
    this.time = 0
    this._lastShip = new THREE.Vector3()

    for (const s of stars) this.specs.set(s.id, this.generate(s))
  }

  // ── 用真实星表字段做种子的确定性生成 ──────────────────────────────────
  generate (star) {
    const rand = mulberry32(star.hip * 2654435761 + 17)
    const roman = (i) => ROMAN[i] || ('h' + i)

    // 亮星（星等小）行星更多：这是"基于 NASA 数据"的可感知之处
    const bright = clamp((2.2 - (star.mag ?? 1.5)) / 3.6, 0, 1)
    const n = 2 + Math.floor(rand() * 2 + bright * 2.6)
    const starColor = '#' + new THREE.Color(star.color).getHexString()

    // 色温：bv 越小越蓝。偏红/偏蓝的星给的行星配色也偏一点
    const bv = star.bv ?? 0.6
    const hueBase = bv < 0.2 ? 0.58 : bv > 1.2 ? 0.055 : 0.10

    const planets = []
    let a = 900 + rand() * 500

    for (let i = 0; i < n; i++) {
      const tGas = rand()
      const isGas = tGas > 0.62 && i >= 1
      const isIce = !isGas && i >= n - 1 && rand() > 0.55
      const type = isGas ? 'gas' : isIce ? 'ice' : (rand() > 0.82 ? 'lava' : 'rock')

      const hue = isGas
        ? (rand() > 0.5 ? 0.085 + rand() * 0.06 : 0.55 + rand() * 0.08)   // 棕黄带 / 青蓝
        : type === 'ice'
          ? 0.52 + rand() * 0.07
          : type === 'lava'
            ? 0.02 + rand() * 0.04
            : hueBase + (rand() - 0.5) * 0.16

      const sat = type === 'gas' ? 0.42 + rand() * 0.24 : 0.30 + rand() * 0.42
      const colA = new THREE.Color().setHSL((hue + 1) % 1, sat, 0.22 + rand() * 0.14)
      const colB = new THREE.Color().setHSL((hue + 0.03 + rand() * 0.05) % 1, sat * 0.9, 0.42 + rand() * 0.18)
      const colC = new THREE.Color().setHSL((hue + 0.55 + rand() * 0.15) % 1, sat * 0.7, type === 'lava' ? 0.52 : 0.30 + rand() * 0.2)

      const radius = isGas ? 200 + rand() * 220 : isIce ? 90 + rand() * 70 : 45 + rand() * 95
      const orbit = a
      a += 620 + rand() * 900 + (isGas ? 900 : 0)
      a = Math.min(a, 9200)
      const periodDays = 26 + orbit / 190 + rand() * 40

      planets.push({
        index: i,
        name: star.name + ' ' + roman(i),
        type,
        radius,
        orbit,
        ecc: rand() * 0.16,
        inc: (rand() - 0.5) * 0.5,
        phase: rand() * TAU,
        period: periodDays,     // 视觉上用压缩时间
        tilt: (rand() - 0.5) * 0.9,
        spin0: rand() * TAU,
        spinRate: 0.05 + rand() * 0.12,
        gas: isGas,
        ice: isIce ? 1 : clamp(rand() * 0.55, 0, 1),
        rough: rand(),
        colA: colA.getHex(),
        colB: colB.getHex(),
        colC: colC.getHex(),
        atmo: new THREE.Color().setHSL((hue + 0.04) % 1, 0.6, 0.55).getHex(),
        starColor,
        seed: Math.floor(rand() * 1000) + i * 7.13,
        ring: isGas && rand() > 0.45,
        moons: []
      })

      // 卫星 0~3 颗
      const mn = Math.floor(rand() * 3.4)
      for (let k = 0; k < mn; k++) {
        const mr = radius * (0.09 + rand() * 0.16)
        const mCol = new THREE.Color().setHSL(0.08 + rand() * 0.1, 0.06 + rand() * 0.1, 0.4 + rand() * 0.2)
        planets[planets.length - 1].moons.push({
          radius: mr,
          orbit: radius * (1.9 + k * 0.9 + rand() * 0.5),
          period: 6 + rand() * 14,
          phase: rand() * TAU,
          inc: (rand() - 0.5) * 0.7,
          colA: mCol.clone().multiplyScalar(0.55).getHex(),
          colB: mCol.getHex(),
          colC: new THREE.Color(0xcfd6de).getHex(),
          seed: rand() * 300
        })
      }
    }

    return { star, planets }
  }

  // ── 构建（懒加载）─────────────────────────────────────────────────────
  ensure (star, shipPos) {
    if (this.built.has(star.id)) return this.built.get(star.id)
    const spec = this.specs.get(star.id)
    if (!spec) return null

    const group = new THREE.Group()
    group.position.copy(star.pos)
    this.scene.add(group)

    const bodies = []
    for (const p of spec.planets) {
      const orbitHolder = new THREE.Group()
      orbitHolder.rotation.x = p.inc
      group.add(orbitHolder)

      const mat = makeMaterial(p)
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 48, 32), mat)
      mesh.name = p.name
      orbitHolder.add(mesh)

      const atmo = createAtmosphere(p.radius * 1.045, p.atmo, {
        strength: p.gas ? 0.85 : 0.6,
        power: p.gas ? 2.4 : 3.0
      })
      orbitHolder.add(atmo)

      let ring = null
      if (p.ring) {
        if (!this.ringTex) this.ringTex = ringTexture()
        ring = createRing(p.radius * 1.45, p.radius * 2.4, this.ringTex, { opacity: 0.6 })
        orbitHolder.add(ring)
      }

      // 卫星轨道
      const moons = p.moons.map(m => {
        const mMat = makeMaterial({
          ...p,
          colA: m.colA, colB: m.colB, colC: m.colC,
          gas: false, ice: 0.25, rough: 0.8, seed: m.seed,
          atmo: m.colB
        })
        const mm = new THREE.Mesh(new THREE.SphereGeometry(m.radius, 24, 16), mMat)
        orbitHolder.add(mm)
        return { data: m, mesh: mm, mat: mMat }
      })

      bodies.push({ data: p, mesh, mat, atmo, ring, moons, orbitHolder })
    }

    const entry = { star, group, bodies, spec }
    this.built.set(star.id, entry)
    this.order.push(star.id)
    // LRU：只保留最近 4 个星系，其余拆掉（避免 22 系 × 几十个球全部驻留）
    while (this.order.length > 4) {
      const oldId = this.order.shift()
      const old = this.built.get(oldId)
      if (!old) continue
      this.disposeEntry(old)
      this.built.delete(oldId)
    }
    return entry
  }

  disposeEntry (entry) {
    entry.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose()
      if (o.material) o.material.dispose()
    })
    this.scene.remove(entry.group)
  }

  // 距离该恒星多远才构建：跃迁落点 1600，留足余量
  update (dt, shipPos) {
    this.time += dt
    const near = this.nearestStar(shipPos)
    if (near && near.dist < 12000) this.ensure(near.star, shipPos)

    const tmp = new THREE.Vector3()
    for (const entry of this.built.values()) {
      const starPos = entry.star.pos
      for (const b of entry.bodies) {
        const p = b.data
        const ang = p.phase + this.time * (TAU / (p.period * 6))
        const r = p.orbit * (1 + p.ecc * Math.cos(ang * 1.3))
        b.mesh.position.set(Math.cos(ang) * r, Math.sin(ang) * p.inc * r * 0.08, Math.sin(ang) * r)
        b.mesh.rotation.z = p.tilt
        b.mesh.rotation.y = p.spin0 + this.time * p.spinRate
        if (b.ring) {
          b.ring.position.copy(b.mesh.position)
          b.ring.rotation.z = p.tilt * 0.4
        }

        // 光照方向：从行星指向它自己的恒星（恒星就在 group 原点）
        tmp.copy(b.mesh.position).negate()
        if (tmp.lengthSq() < 1e-6) tmp.set(1, 0, 0)
        tmp.normalize()
        b.mat.uniforms.uSunDir.value.copy(tmp)
        b.atmo.material.uniforms.uSunDir.value.copy(tmp)

        for (const m of b.moons) {
          const ma = m.data.phase + this.time * (TAU / (m.data.period * 6))
          m.mesh.position.set(
            Math.cos(ma) * m.data.orbit,
            Math.sin(ma) * m.data.orbit * Math.sin(m.data.inc),
            Math.sin(ma) * m.data.orbit
          ).add(b.mesh.position)
          m.mesh.rotation.y = ma
          m.mat.uniforms.uSunDir.value.copy(tmp)
        }
      }
      const d = starPos.distanceTo(shipPos)
      entry.group.visible = d < 120000
    }
  }

  nearestStar (pos) {
    let best = null
    let bd = Infinity
    for (const s of this.stars) {
      const d = s.pos.distanceTo(pos)
      if (d < bd) { bd = d; best = s }
    }
    return best ? { star: best, dist: bd } : null
  }

  // HUD 用：当前所在星系的行星清单
  snapshot (shipPos) {
    const near = this.nearestStar(shipPos)
    if (!near || near.dist > 14000) return null
    const entry = this.built.get(near.star.id)
    const spec = this.specs.get(near.star.id)
    if (!spec) return null
    return {
      star: near.star.name,
      hip: near.star.hip,
      distLy: near.dist / LY,
      bodies: spec.planets.map(p => ({
        name: p.name,
        type: p.type,
        radiusKm: Math.round(p.radius * 80),
        moons: p.moons.length,
        ring: p.ring,
        orbitAU: +(p.orbit / 1200).toFixed(2),
        color: '#' + new THREE.Color(p.colB).getHexString()
      })),
      built: !!entry
    }
  }
}