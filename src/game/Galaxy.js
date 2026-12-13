import * as THREE from 'three'
import {
  TAU, GALAXY_RADIUS, GALAXY_STAR_COUNT, GALAXY_BAND_COUNT, GALAXY_HALO_COUNT,
  LY, clamp
} from './constants.js'
import { skyToWorld, colorFromBV } from './sky.js'
import { RealStars } from './RealStars.js'

// 程序化径向渐变贴图：恒星光斑（不落盘）
let _glow = null
function glowTexture () {
  if (_glow) return _glow
  const S = 128
  const cv = document.createElement('canvas')
  cv.width = cv.height = S
  const ctx = cv.getContext('2d')
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
  g.addColorStop(0.0, 'rgba(255,255,255,1)')
  g.addColorStop(0.045, 'rgba(255,252,246,0.78)')
  g.addColorStop(0.13, 'rgba(206,228,255,0.34)')
  g.addColorStop(0.32, 'rgba(150,192,255,0.10)')
  g.addColorStop(0.62, 'rgba(90,140,220,0.030)')
  g.addColorStop(1.0, 'rgba(50,100,200,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, S, S)
  _glow = new THREE.CanvasTexture(cv)
  _glow.colorSpace = THREE.SRGBColorSpace
  return _glow
}

/**
 * 22 颗可跃迁抵达的恒星，全部使用 NASA HEASARC / Hipparcos 主表的真实数据：
 * [中文名, HIP 编号, 赤经°, 赤纬°, 距离 ly, V 星等, B−V 色指数]
 * 赤经 0h 在春分点，距离对天津四、参宿二这类超远亮星取视差下限（约 3.2 kly / 1.3 kly）。
 */
const NAMED = [
  ['天狼', 32349, 101.29, -16.71, 8.60, -1.44, 0.01],
  ['老人星', 30438, 95.99, -52.70, 312.71, -0.62, 0.16],
  ['大角星', 69673, 213.92, 19.19, 36.71, -0.05, 1.24],
  ['半人马座α', 71683, 219.92, -60.84, 4.39, -0.01, 0.71],
  ['织女星', 91262, 279.23, 38.78, 25.30, 0.03, 0.00],
  ['五车二', 24608, 79.17, 46.00, 42.20, 0.08, 0.80],
  ['参宿七', 24436, 78.63, -8.20, 772.88, 0.18, -0.03],
  ['南河三', 37279, 114.83, 5.23, 11.41, 0.40, 0.43],
  ['参宿四', 27989, 88.79, 7.41, 427.47, 0.45, 1.50],
  ['水委一', 7588, 24.43, -57.24, 143.81, 0.45, -0.16],
  ['河鼓二', 97649, 297.69, 8.87, 16.77, 0.76, 0.22],
  ['毕宿五', 21421, 68.98, 16.51, 65.11, 0.87, 1.54],
  ['心宿二', 80763, 247.35, -26.43, 603.99, 1.06, 1.86],
  ['角宿一', 65474, 201.30, -11.16, 262.18, 0.98, -0.23],
  ['北河三', 37826, 116.33, 28.03, 33.71, 1.16, 0.99],
  ['北落师门', 113368, 344.41, -29.62, 25.07, 1.17, 0.14],
  ['天津四', 102098, 310.36, 45.28, 3229.0, 1.25, 0.09],
  ['轩辕十四', 49669, 152.09, 11.97, 77.49, 1.36, -0.09],
  ['北河二', 36850, 113.65, 31.89, 51.55, 1.58, 0.03],
  ['参宿五', 25336, 81.28, 6.35, 243.04, 1.64, -0.22],
  ['参宿二', 26311, 84.05, -1.20, 1342.0, 1.69, -0.18],
  ['参宿一', 26727, 85.19, -1.94, 817.43, 1.74, -0.20]
]

export class Galaxy {
  constructor (scene) {
    this.scene = scene
    this.group = new THREE.Group()
    scene.add(this.group)

    this.buildDisk()
    this.buildStars()
    this.buildStateLight()

    // 真实恒星层（异步加载，失败时保留程序化银河）
    this.realStars = new RealStars(this.group)
    this.real = null
    this.realStars.load().then((json) => {
      if (!json) return
      this.real = json
      // 真实星点亮之后，把程序化银河盘压暗一点，让真实星成为主体
      this.disk.material.uniforms.uOpacity.value = 0.62
      this.mergeRealStars()
      this.rebuildMapPoints()
    })

    // 星表加载完成后的星池：22 颗具名恒星 + 全部 Hipparcos 星
    this.all = null
    this.onStarsReady = null

    this.visited = new Set()
    this.rebuildMapPoints()
  }

  /**
   * 把 10000 颗 Hipparcos 星并进可选中星池（去重：具名恒星已在其中）。
   * 星图、准星锁定、星表星系生成都从这里取，玩家能抵达的不再只是 22 颗。
   */
  mergeRealStars () {
    if (!this.realStars || !this.realStars.list) return
    const seen = new Set(this.stars.map(s => s.hip))
    const extra = this.realStars.list.filter(s => !seen.has(s.hip))
    this.all = this.stars.concat(extra)
    if (this.onStarsReady) this.onStarsReady(this.all)
  }

  allStars () {
    return this.all || this.stars
  }

  // 星图快照用的低密度采样（真星约占一半，程序化银河占一半）
  rebuildMapPoints () {
    const pts = []
    const p = this.disk.geometry.attributes.position.array
    for (let i = 0; i < p.length / 3; i += 31) {
      pts.push({ x: p[i * 3], z: p[i * 3 + 2], c: 'gal' })
    }
    if (this.realStars && this.realStars.sample.length) {
      for (const s of this.realStars.sample) pts.push({ x: s.x, z: s.z, c: 'real' })
    }
    this.mapPoints = pts
  }

  // 银河盘：三条对数螺旋臂 + 外侧浓密带 + 弥散晕。
  // 点云在盘面(XZ)生成，最后整体按银河北极转到真实银道面姿态。
  buildDisk () {
    const total = GALAXY_STAR_COUNT + GALAXY_BAND_COUNT + GALAXY_HALO_COUNT
    const pos = new Float32Array(total * 3)
    const col = new Float32Array(total * 3)
    const sizes = new Float32Array(total)
    const c = new THREE.Color()
    const v = new THREE.Vector3()
    let i = 0

    const gauss = () => {
      let u = 0, v2 = 0
      while (u === 0) u = Math.random()
      while (v2 === 0) v2 = Math.random()
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v2)
    }

    const push = (x, y, z, color, size) => {
      if (i >= total) return
      // 程序化银河本来就定义在银道坐标系里（XZ = 银道面），不需要再转；
      // 真实恒星给出的是赤道坐标，它们在 sky.js 里已经被转到同一坐标系。
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z
      col[i * 3] = color.r; col[i * 3 + 1] = color.g; col[i * 3 + 2] = color.b
      sizes[i] = size
      i++
    }

    // 1. 螺旋臂
    for (let n = 0; n < GALAXY_STAR_COUNT; n++) {
      const arm = n % 3
      const t = Math.pow(Math.random(), 0.62)
      const r = 0.14 * GALAXY_RADIUS + t * 0.88 * GALAXY_RADIUS
      const twist = Math.log(1 + (r / GALAXY_RADIUS) * 9) * 1.85
      const spread = 0.16 + 0.46 * (r / GALAXY_RADIUS)
      const a = arm * (TAU / 3) + twist + gauss() * spread
      const rr = r + gauss() * GALAXY_RADIUS * 0.02
      const y = gauss() * GALAXY_RADIUS * 0.022 * (1.15 - 0.7 * (r / GALAXY_RADIUS))

      const warm = clamp(1 - r / GALAXY_RADIUS, 0, 1)
      const roll = Math.random()
      if (roll > 0.965) c.setHSL(0.06, 0.62, 0.78)                    // 红巨星
      else if (roll > 0.86) c.setHSL(0.58, 0.55, 0.86)                // 蓝白巨星
      else c.setHSL(0.08 + warm * 0.05, 0.32 * (1 - warm * 0.5), 0.62 + Math.random() * 0.3)

      push(Math.cos(a) * rr, y, Math.sin(a) * rr, c, 0.5 + Math.pow(Math.random(), 3.4) * 1.5)
    }

    // 2. 银河带：从盘内看过去的那条亮带
    for (let n = 0; n < GALAXY_BAND_COUNT; n++) {
      const a = Math.random() * TAU
      const r = GALAXY_RADIUS * (0.72 + Math.random() * 0.24)
      const y = gauss() * GALAXY_RADIUS * 0.014
      const roll = Math.random()
      if (roll > 0.9) c.setHSL(0.07, 0.55, 0.8)
      else c.setHSL(0.57 + Math.random() * 0.06, 0.34, 0.66 + Math.random() * 0.28)
      push(Math.cos(a) * r, y, Math.sin(a) * r, c, 0.42 + Math.pow(Math.random(), 4) * 1.2)
    }

    // 3. 弥散晕（球状星团与背景星）
    for (let n = 0; n < GALAXY_HALO_COUNT; n++) {
      const dir = new THREE.Vector3().randomDirection()
      const r = GALAXY_RADIUS * (0.35 + Math.pow(Math.random(), 0.7) * 0.72)
      c.setHSL(0.56 + Math.random() * 0.08, 0.28, 0.55 + Math.random() * 0.3)
      push(dir.x * r, dir.y * r * 0.55, dir.z * r, c, 0.34 + Math.random() * 0.8)
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))

    const mat = new THREE.ShaderMaterial({
      uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) }, uOpacity: { value: 0.86 } },
      vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

        attribute float aSize;
        varying vec3 vColor;
        uniform float uPixelRatio;
        void main () {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

          gl_PointSize = aSize * uPixelRatio * 1.15;
        }
      `,
      fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

        precision highp float;
        varying vec3 vColor;
        uniform float uOpacity;
        void main () {
	#include <logdepthbuf_fragment>

          vec2 d = gl_PointCoord - vec2(0.5);
          float a = (1.0 - smoothstep(0.05, 0.5, length(d))) * uOpacity;
          if (a < 0.015) discard;
          gl_FragColor = vec4(vColor * (0.6 + a * 0.85), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      blending: THREE.AdditiveBlending
    })

    this.disk = new THREE.Points(geo, mat)
    this.disk.frustumCulled = false
    this.group.add(this.disk)
  }

  // 22 颗可跃迁抵达的真实恒星：光斑 + 实心核，位置由真实赤道坐标换算
  buildStars () {
    this.stars = NAMED.map(([name, hip, ra, dec, ly, mag, bv], idx) => {
      const color = colorFromBV(bv)
      const pos = skyToWorld(ra, dec, ly)
      // 越亮的星，光斑越大
      const scale = 640 + clamp(2.2 - mag, 0, 3.6) * 190

      const sprMat = new THREE.SpriteMaterial({
        map: glowTexture(),
        color,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.95
      })
      const sprite = new THREE.Sprite(sprMat)
      sprite.position.copy(pos)
      sprite.scale.setScalar(scale)
      this.group.add(sprite)

      const core = new THREE.Mesh(
        new THREE.SphereGeometry(26, 16, 12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
      )
      core.position.copy(pos)
      this.group.add(core)

      return {
        kind: 'star',
        id: 'hip' + hip, hip, name, color: color.getHex(), pos, scale,
        sprite, core, radius: 26, ly, mag, bv,
        ra, dec, spectral: null, idx
      }
    })
  }

  // 抵达恒星附近时的照明（只用一个复用的点光源）
  buildStateLight () {
    this.light = new THREE.PointLight(0xffffff, 0, 26000, 2)
    this.light.visible = false
    this.group.add(this.light)
  }

  nearest (pos) {
    const list = this.allStars()
    let best = null
    let bd = Infinity
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const d = s.pos.distanceToSquared(pos)
      if (d < bd) { bd = d; best = s }
    }
    return { star: best, dist: Math.sqrt(bd) }
  }

  // 视野锥内最居中的恒星，作为跃迁锁定目标
  pickTarget (pos, forward) {
    let best = null
    let bestDot = -1
    for (const s of this.stars) {
      const to = s.pos.clone().sub(pos)
      const d = to.length()
      if (d < 900) continue
      const dot = to.normalize().dot(forward)
      if (dot < 0.90) continue
      if (dot > bestDot) { bestDot = dot; best = s }
    }
    return best
  }

  update (dt, elapsed, shipPos) {
    const { star, dist } = this.nearest(shipPos)
    if (star && dist < 5200) {
      this.light.visible = true
      this.light.position.copy(star.pos)
      this.light.color.setHex(star.color)
      this.light.intensity = 42000 * Math.pow(clamp(1 - dist / 5200, 0, 1), 1.6) + 600
    } else {
      this.light.visible = false
      this.light.intensity = 0
    }

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i]
      const pulse = 0.94 + 0.06 * Math.sin(elapsed * 1.7 + i * 1.9)
      // 光斑按距离收缩：远处是一颗星，贴脸时不会糊成一片白
      const d = s.pos.distanceTo(shipPos)
      const cap = Math.max(120, d * 0.14)
      s.sprite.scale.setScalar(Math.min(s.scale * pulse, cap))
      s.sprite.material.opacity = 0.88 + 0.08 * Math.sin(elapsed * 2.3 + i)
    }
    this._nearest = { star, dist }
  }

  // 小地图数据
  snapshot (shipPos, target) {
    return {
      radius: GALAXY_RADIUS,
      points: this.mapPoints,
      stars: this.stars.map(s => ({
        x: s.pos.x, z: s.pos.z, name: s.name, ly: s.ly, hip: s.hip, idx: s.idx,
        color: '#' + new THREE.Color(s.color).getHexString()
      })),
      ship: { x: shipPos.x, z: shipPos.z },
      target: target ? { x: target.pos.x, z: target.pos.z, name: target.name } : null,
      real: this.real ? this.real.count : 0,
      lyScale: GALAXY_RADIUS / LY
    }
  }
}