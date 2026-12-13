import * as THREE from 'three'
import { SUN_RADIUS, TAU } from './constants.js'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

function glowTexture () {
  const s = 256
  const c = document.createElement('canvas')
  c.width = c.height = s
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.22, 'rgba(255,236,190,0.85)')
  g.addColorStop(0.5, 'rgba(255,150,60,0.28)')
  g.addColorStop(1, 'rgba(255,90,20,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, s, s)
  return new THREE.CanvasTexture(c)
}

const windVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  attribute vec3 aDir;
  attribute float aSeed;
  uniform float uTime;
  uniform float uOpacity;
  varying float vA;
  void main () {
    float span = 1400.0;
    float r = mod(aSeed * span + uTime * (26.0 + aSeed * 34.0), span) + ${SUN_RADIUS.toFixed(1)} * 1.2;
    vec3 p = aDir * r;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

    gl_PointSize = clamp(2.0 * (260.0 / max(-mv.z, 1.0)), 1.0, 3.5);
    vA = uOpacity * (0.25 + 0.75 * aSeed) * (1.0 - smoothstep(span * 0.55, span, r));
  }
`

const windFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  varying float vA;
  void main () {
	#include <logdepthbuf_fragment>

    vec2 d = gl_PointCoord - vec2(0.5);
    float a = (1.0 - smoothstep(0.0, 0.5, length(d))) * vA;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vec3(1.0, 0.72, 0.42) * a * 1.4, a);
  }
`

const cmeVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  attribute vec3 aDir;
  attribute float aSpeed;
  attribute float aSeed;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSize;
  varying float vA;
  varying float vSeed;
  void main () {
    float r = ${(SUN_RADIUS * 1.15).toFixed(2)} + (22.0 + aSpeed * 62.0) * uTime;
    vec3 p = aDir * r + normalize(aDir) * 0.0;
    // 轻微湍流
    p += vec3(sin(uTime * 1.7 + aSeed * 31.0), cos(uTime * 1.3 + aSeed * 17.0), sin(uTime * 1.1 + aSeed * 11.0)) * (6.0 + uTime * 1.5);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

    gl_PointSize = clamp(uSize * (1.0 + aSeed) * (620.0 / max(-mv.z, 1.0)), 1.0, 5.0);
    vA = uOpacity * (0.35 + 0.65 * aSeed);
    vSeed = aSeed;
  }
`

const cmeFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  varying float vA;
  varying float vSeed;
  void main () {
	#include <logdepthbuf_fragment>

    vec2 d = gl_PointCoord - vec2(0.5);
    float a = (1.0 - smoothstep(0.05, 0.5, length(d))) * vA;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(1.0, 0.32, 0.08), vec3(1.0, 0.90, 0.72), vSeed);
    gl_FragColor = vec4(col * a * 1.8, a);
  }
`

/** GOES 级耀斑强度 */
const CLASSES = [
  { name: 'C', prob: 0.52, min: 0.25, max: 0.6, heat: 0.5 },
  { name: 'M', prob: 0.34, min: 0.6, max: 1.0, heat: 1.0 },
  { name: 'X', prob: 0.14, min: 1.0, max: 1.8, heat: 1.8 }
]

export class SolarActivity {
  constructor (scene, sun, callbacks = {}) {
    this.scene = scene
    this.sun = sun
    this.cb = callbacks      // { onFlare, onCME, onWarning }
    this.flares = []
    this.cmes = []
    this.nextFlare = 14 + Math.random() * 12
    this.nextCME = 40 + Math.random() * 30
    this.time = 0
    this.glowTex = glowTexture()

    this.buildWind()

    // 活动区（与太阳自转同步漂移）
    this.regions = [
      { lon: 0.4, lat: 0.28, size: 1.0, drift: 0.0022 },
      { lon: 2.1, lat: -0.18, size: 0.8, drift: 0.0018 },
      { lon: 3.6, lat: 0.12, size: 1.2, drift: 0.0026 },
      { lon: 4.9, lat: -0.33, size: 0.7, drift: 0.0014 },
      { lon: 5.8, lat: 0.05, size: 0.9, drift: 0.0020 }
    ]
  }

  buildWind () {
    const N = 2600
    const g = new THREE.BufferGeometry()
    const pos = new Float32Array(N * 3)
    const dir = new Float32Array(N * 3)
    const seed = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      const v = new THREE.Vector3().randomDirection()
      dir[i * 3] = v.x; dir[i * 3 + 1] = v.y; dir[i * 3 + 2] = v.z
      seed[i] = Math.random()
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4000)
    this.windMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.5 } },
      vertexShader: windVert,
      fragmentShader: windFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    this.wind = new THREE.Points(g, this.windMat)
    this.wind.frustumCulled = false
    this.sun.group.add(this.wind)
  }

  pickRegion () {
    return this.regions[Math.floor(Math.random() * this.regions.length)]
  }

  /** 触发一次耀斑，cls 可强制指定 C/M/X */
  triggerFlare (cls = null, opts = {}) {
    const def = cls
      ? CLASSES.find(c => c.name === cls) || CLASSES[1]
      : (() => {
          const r = Math.random()
          if (r < 0.14) return CLASSES[2]
          if (r < 0.5) return CLASSES[1]
          return CLASSES[0]
        })()
    const region = opts.region || this.pickRegion()
    const lon = region.lon + (Math.random() - 0.5) * 0.12
    const lat = region.lat + (Math.random() - 0.5) * 0.1
    const power = def.min + Math.random() * (def.max - def.min)
    const pos = this.sun.surfacePoint(lon, lat, SUN_RADIUS * 0.05)

    // 耀斑环
    const loops = cls === 'X' ? 3 : cls === 'M' ? 2 : 1
    for (let i = 0; i < loops; i++) {
      this.sun.flareLoop(lon + (Math.random() - 0.5) * 0.1, lat + (Math.random() - 0.5) * 0.08)
    }

    // 白闪
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex,
      color: new THREE.Color(1.0, 0.92, 0.78),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 1
    }))
    flash.position.copy(pos)
    flash.scale.setScalar(SUN_RADIUS * 1.2)
    this.sun.group.add(flash)

    // 日面激波环
    const ringGeo = new THREE.RingGeometry(SUN_RADIUS * 0.06, SUN_RADIUS * 0.1, 64)
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xffd9a0,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    }))
    ring.position.copy(pos)
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pos.clone().normalize())
    this.sun.group.add(ring)

    const flare = {
      pos: pos.clone(),
      power,
      cls: def.name,
      age: 0,
      life: 4.5 + power * 2,
      heat: def.heat * power,
      flash, ring
    }
    this.flares.push(flare)
    this.cb.onFlare && this.cb.onFlare(flare)
    return flare
  }

  /** 日冕物质抛射：沿指定方向喷出等离子体壳层 */
  triggerCME (opts = {}) {
    const region = opts.region || this.pickRegion()
    const lon = region.lon
    const lat = region.lat
    const origin = this.sun.surfacePoint(lon, lat, SUN_RADIUS)
    const dir = opts.dir ? opts.dir.clone().normalize() : origin.clone().normalize()
    const halfAngle = opts.halfAngle || 0.34 + Math.random() * 0.12

    const N = 5200
    const g = new THREE.BufferGeometry()
    const dirs = new Float32Array(N * 3)
    const speeds = new Float32Array(N)
    const seeds = new Float32Array(N)
    const base = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
    for (let i = 0; i < N; i++) {
      const a = Math.random() * TAU
      const rr = Math.sqrt(Math.random()) * halfAngle
      const v = new THREE.Vector3(Math.sin(rr) * Math.cos(a), Math.cos(rr), Math.sin(rr) * Math.sin(a))
      v.applyQuaternion(base)
      dirs[i * 3] = v.x; dirs[i * 3 + 1] = v.y; dirs[i * 3 + 2] = v.z
      speeds[i] = 0.25 + Math.random() * 0.85
      seeds[i] = Math.random()
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
    g.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3))
    g.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6000)

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uSize: { value: 0.42 }
      },
      vertexShader: cmeVert,
      fragmentShader: cmeFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    const points = new THREE.Points(g, mat)
    points.frustumCulled = false
    this.sun.group.add(points)

    const cme = {
      dir, origin: origin.clone(), halfAngle, age: 0, life: 46,
      front: SUN_RADIUS * 1.15, points, mat, speed: opts.speed || 46,
      warned: false
    }
    this.cmes.push(cme)
    this.cb.onCME && this.cb.onCME(cme)
    return cme
  }

  update (dt, elapsed) {
    this.time += dt
    this.windMat.uniforms.uTime.value = elapsed
    this.windMat.uniforms.uOpacity.value = 0.32 + this.sun.activity * 0.25

    // 活动区漂移
    for (const r of this.regions) r.lon += r.drift * dt

    // 随机耀斑
    this.nextFlare -= dt
    if (this.nextFlare <= 0) {
      this.triggerFlare()
      this.nextFlare = 16 + Math.random() * 22
    }
    // 随机 CME（与耀斑弱相关）
    this.nextCME -= dt
    if (this.nextCME <= 0) {
      this.triggerCME()
      this.nextCME = 55 + Math.random() * 45
    }

    // 耀斑演化
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i]
      f.age += dt
      const t = Math.min(1, f.age / f.life)
      const left = Math.max(0, 1 - t)
      f.flash.scale.setScalar(SUN_RADIUS * (1.1 + t * 2.4) * (0.6 + f.power * 0.6))
      f.flash.material.opacity = left ** 1.6
      const s = 1 + t * 2.4 * (0.5 + f.power)
      f.ring.scale.setScalar(s)
      f.ring.material.opacity = 0.55 * left * left
      if (f.age > f.life) {
        this.sun.group.remove(f.flash, f.ring)
        f.flash.material.dispose()
        f.ring.geometry.dispose()
        f.ring.material.dispose()
        this.flares.splice(i, 1)
      }
    }

    // CME 演化
    for (let i = this.cmes.length - 1; i >= 0; i--) {
      const c = this.cmes[i]
      c.age += dt
      c.mat.uniforms.uTime.value = c.age
      c.mat.uniforms.uOpacity.value = Math.max(0, 1 - c.age / c.life) * 0.85
      c.front = SUN_RADIUS * 1.15 + (22 + c.speed * 0.62) * c.age
      if (c.age > c.life) {
        this.sun.group.remove(c.points)
        c.points.geometry.dispose()
        c.mat.dispose()
        this.cmes.splice(i, 1)
      }
    }
  }

  /** 飞船是否处于 CME 激波之中 → 返回强度 0..1 */
  cmeExposure (pos) {
    let hit = 0
    const d = pos.length()
    if (d < 1) return 0
    const dir = pos.clone().normalize()
    for (const c of this.cmes) {
      const ang = Math.acos(THREE.MathUtils.clamp(dir.dot(c.dir), -1, 1))
      if (ang > c.halfAngle * 1.35) continue
      const near = 1 - Math.min(1, Math.abs(d - c.front) / (c.front * 0.28 + 60))
      if (near > 0) hit = Math.max(hit, near * Math.min(1, c.mat.uniforms.uOpacity.value * 2))
    }
    return hit
  }
}