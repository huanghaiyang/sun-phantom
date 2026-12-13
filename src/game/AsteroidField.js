import * as THREE from 'three'
import { AU, TAU, GALAXY_RADIUS, clamp } from './constants.js'

/**
 * 陨石带 / 小行星
 *
 * 三层：
 *  1) 太阳系主带 —— 2.1~3.3 AU 的真实位置，玩家在黄道面巡航时能穿过去
 *  2) 星际环带 —— 每颗具名恒星周围一条（不是每颗都有），跃迁抵达后抬头就能看见
 *  3) 深空游离带 —— 盘面上若干处，长距离巡航时的"路标"
 *
 * 带里的富矿可以开采，精炼成聚变推进剂（燃料）。这是长跃迁之间唯一的补给手段。
 */

const ORE_KINDS = [
  { key: 'deuterium', name: '氘冰', color: 0x7fe4ff, fuel: 22, hardness: 1.0 },
  { key: 'ilmenite', name: '钛铁矿', color: 0xffb066, fuel: 28, hardness: 1.15 },
  { key: 'crystal', name: '稀土晶簇', color: 0xff7ad9, fuel: 34, hardness: 1.35 }
]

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

function glowTexture (hex) {
  const S = 96
  const cv = document.createElement('canvas')
  cv.width = cv.height = S
  const ctx = cv.getContext('2d')
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
  const c = new THREE.Color(hex)
  const rgb = `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`
  g.addColorStop(0, `rgba(255,255,255,0.95)`)
  g.addColorStop(0.18, `rgba(${rgb},0.62)`)
  g.addColorStop(0.52, `rgba(${rgb},0.14)`)
  g.addColorStop(1, `rgba(${rgb},0)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, S, S)
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

// 岩石材质：没有场景灯也能看清 —— 自带一点半球环境光 + 恒星方向的主光 + 边缘冷光
// 形状：基础球只在 CPU 上做一次"粗凿"，真正的不规则靠着色器里的逐实例噪声位移，
// 每块石头的 seed 不同 → 140 块没有两块重样；法线在片元里用屏幕导数取面法线，得到硬棱面。
const ROCK_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  attribute float aSeed;
  varying vec3 vN;
  varying vec3 vW;
  varying vec3 vObj;
  varying float vShade;
  varying float vSeed;

  float hash31 (vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }
  float vnoise (vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  void main () {
    vec3 p = position;
    float seed = 0.0;
    #ifdef USE_INSTANCING
      seed = aSeed;
    #endif
    vec3 dir = normalize(p + 1e-6);
    // 大块起伏（棱、脊）+ 中频碎面 + 高频麻点
    float n1 = vnoise(dir * 1.9 + seed * 13.7);
    float n2 = vnoise(dir * 4.6 + seed * 27.3);
    float n3 = vnoise(dir * 11.0 + seed * 41.1);
    float disp = (n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.11 + (n3 - 0.5) * 0.035;
    // 压掉一部分球面：让碎块有"崩掉一角"的断面
    float bite = smoothstep(0.55, 0.95, dot(dir, normalize(vec3(
      fract(seed * 7.13) - 0.5, fract(seed * 3.71) - 0.5, fract(seed * 5.37) - 0.5
    ) + vec3(0.001))));
    disp -= bite * 0.14;
    vec3 dp = p + dir * disp;
    vObj = dp;

    #ifdef USE_INSTANCING
      vec4 ip = instanceMatrix * vec4(dp, 1.0);
      mat3 im = mat3(instanceMatrix);
      vN = normalize(mat3(modelMatrix) * im * normal);
      vW = (modelMatrix * ip).xyz;
      // 用实例平移量做确定性明暗扰动，避免一排岩石颜色完全相同
      vShade = 0.84 + 0.32 * fract(dot(instanceMatrix[3].xyz, vec3(0.013, 0.017, 0.019)));
    #else
      vN = normalize(mat3(modelMatrix) * normal);
      vW = (modelMatrix * vec4(dp, 1.0)).xyz;
      vShade = 1.0;
    #endif
    vSeed = seed;
    gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
	#include <logdepthbuf_vertex>

  }
`

const ROCK_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uColor;
  uniform vec3 uLightDir;
  uniform vec3 uLightColor;
  uniform vec3 uGlow;
  uniform float uGlowGain;
  varying vec3 vN;
  varying vec3 vW;
  varying vec3 vObj;
  varying float vShade;
  varying float vSeed;

  float hash31 (vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }
  float vnoise (vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  void main () {
	#include <logdepthbuf_fragment>

    // 几何法线（位移是低频的，直接沿用球面法线再做一次边缘强化即可，避免面片感）
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vW);
    float ndl = max(dot(N, uLightDir), 0.0);
    float wrap = 0.16 + 0.84 * pow(ndl, 0.85);
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.6);

    // 矿物斑驳：铁锈/玄武岩/冰砾三种基色按噪声混合
    float m1 = vnoise(vObj * 1.6 + vSeed * 9.1);
    float m2 = vnoise(vObj * 4.2 + vSeed * 3.3);
    vec3 rock = uColor * (0.86 + m1 * 0.24);
    vec3 rust = vec3(0.38, 0.30, 0.25);
    vec3 ice = vec3(0.60, 0.67, 0.74);
    rock = mix(rock, rust, smoothstep(0.54, 0.95, m1) * 0.30);
    rock = mix(rock, ice, smoothstep(0.60, 0.97, m2) * 0.26);

    float crater = smoothstep(0.58, 0.98, vnoise(vObj * 7.0 + vSeed * 5.7));
    rock *= 0.88 + crater * 0.20;

    vec3 col = rock * vShade * (0.11 + wrap * uLightColor);
    col += uGlow * uGlowGain * (0.25 + rim * 1.5);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

export class AsteroidField {
  constructor (scene, stars) {
    this.scene = scene
    this.group = new THREE.Group()
    scene.add(this.group)

    this.clusters = []
    this.deposits = []
    this.rockParams = []
    this.time = 0
    this._nearCache = null
    this._nearT = 0
    // 可被炮火击中的岩石（每帧刷新，最多 140 条）
    this.solids = []
    this._solidPool = []
    // 碎块掉落物
    this.pickups = []
    this._pickupPool = []
    this.bursts = []

    this.buildClusters(stars || [])
    this.buildPoints()
    this.buildRocks()
    this.buildDeposits()
  }

  // ── 带的数据 ──────────────────────────────────────────────────────────
  buildClusters (stars) {
    let sid = 1
    const rand = mulberry32(0x51f0a7)

    // 1) 太阳系主带（真实 2.1~3.3 AU，压扁到黄道面附近）
    this.clusters.push({
      id: 'main-belt',
      label: '主小行星带',
      center: new THREE.Vector3(0, 0, 0),
      radius: AU * 2.7,
      thickness: AU * 0.085,
      count: 2600,
      size: 0.9,
      color: 0x8f826e,
      tilt: new THREE.Quaternion(),
      host: 'sun'
    })

    // 2) 具名恒星周围的星际环带：约 3/4 的星有，半径避开跃迁落点(1600)
    for (const s of stars) {
      if (rand() > 0.76) continue
      const r = 1.1 * AU + rand() * 1.6 * AU
      const tiltAxis = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize()
      const tiltQ = new THREE.Quaternion().setFromAxisAngle(tiltAxis, (rand() - 0.5) * 0.9)
      this.clusters.push({
        id: 'belt-' + sid++,
        label: s.name + ' 陨石带',
        center: s.pos.clone(),
        radius: r,
        thickness: r * 0.055,
        count: 620,
        size: 1.05,
        color: 0x9a8f7d,
        tilt: tiltQ,
        host: s.name,
        star: s
      })
    }

    // 3) 深空游离带：银河盘面上随机几处，给长途巡航一点参照物
    const deep = [
      ['赫利俄斯残屑带', 0.24, 0.6],
      ['无声群礁', 0.42, 2.4],
      ['铁锈浅滩', 0.58, 4.1],
      ['旧日残骸区', 0.71, 5.2],
      ['暗礁四号', 0.86, 0.9],
      ['未命名碎石环', 0.33, 3.3]
    ]
    for (const [label, rf, af] of deep) {
      const a = af
      const r = GALAXY_RADIUS * rf
      this.clusters.push({
        id: 'deep-' + sid++,
        label,
        center: new THREE.Vector3(Math.cos(a) * r, (rand() - 0.5) * GALAXY_RADIUS * 0.03, Math.sin(a) * r),
        radius: 2.0e5 + rand() * 4.0e5,
        thickness: 3.0e4 + rand() * 5.0e4,
        count: 780,
        size: 1.15,
        color: 0x8e8b86,
        tilt: new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
          (rand() - 0.5) * 1.2
        ),
        host: null
      })
    }
  }

  // ── 点云（所有带合成一次 draw call）────────────────────────────────────
  buildPoints () {
    const total = this.clusters.reduce((n, c) => n + c.count, 0)
    const pos = new Float32Array(total * 3)
    const col = new Float32Array(total * 3)
    const size = new Float32Array(total)
    const tmp = new THREE.Vector3()
    const c = new THREE.Color()
    let i = 0

    for (const cluster of this.clusters) {
      const rand = mulberry32(cluster.id.length * 7919 + cluster.count)
      cluster.phase = rand() * TAU
      // 每个簇自己的近景岩石参数（确定性，避免每帧抖动）
      cluster.rocks = []
      for (let k = 0; k < 90; k++) {
        const a = rand() * TAU
        const rr = cluster.radius * (0.74 + rand() * 0.45)
        cluster.rocks.push({
          a, rr,
          y: (rand() - 0.5) * cluster.thickness * 2,
          s: 0.55 + rand() * 1.9,
          rot: new THREE.Euler(rand() * TAU, rand() * TAU, rand() * TAU)
        })
      }

      for (let k = 0; k < cluster.count; k++) {
        const a = rand() * TAU
        const r = cluster.radius * (0.70 + Math.pow(rand(), 0.55) * 0.52)
        const y = (rand() - 0.5) * cluster.thickness * 2
        tmp.set(Math.cos(a) * r, y, Math.sin(a) * r).applyQuaternion(cluster.tilt)
        tmp.add(cluster.center)
        pos[i * 3] = tmp.x
        pos[i * 3 + 1] = tmp.y
        pos[i * 3 + 2] = tmp.z
        const g = 0.55 + rand() * 0.55
        c.setHex(cluster.color).multiplyScalar(g)
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
        size[i] = cluster.size * (0.5 + Math.pow(rand(), 2.6) * 2.6)
        i++
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uOpacity: { value: 0.92 }
      },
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

          gl_PointSize = clamp(aSize * uPixelRatio * (900.0 / max(-mv.z, 1.0)), 1.0, 7.0);
        }
      `,
      fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

        precision highp float;
        varying vec3 vColor;
        uniform float uOpacity;
        void main () {
	#include <logdepthbuf_fragment>

          vec2 d = gl_PointCoord - vec2(0.5);
          float a = (1.0 - smoothstep(0.10, 0.5, length(d))) * uOpacity;
          if (a < 0.02) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      vertexColors: true
    })

    this.points = new THREE.Points(geo, mat)
    this.points.frustumCulled = false
    this.group.add(this.points)
  }

  // ── 近景岩石（InstancedMesh，只渲染最近的一条带）─────────────────────
  buildRocks () {
    // 二级细分：够多的顶点才能让着色器里的位移长出棱和脊；只做一份几何体，
    // 具体形状由每个实例的 aSeed 决定（同一个球，140 种碎块）。
    // 注意：IcosahedronGeometry 是非索引几何（每个三角形独立顶点），
    // 任何"逐顶点随机"都会把网格拆成互不相连的碎片 —— 形状只能靠着色器里的位置相关噪声。
    const geo = new THREE.IcosahedronGeometry(1, 3)
    geo.computeVertexNormals()

    this.maxRocks = 140
    this._seeds = new Float32Array(this.maxRocks)
    const seedAttr = new THREE.InstancedBufferAttribute(this._seeds, 1)
    seedAttr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aSeed', seedAttr)

    this.rockMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x82796d) },
        uLightDir: { value: new THREE.Vector3(1, 0.4, 0.2).normalize() },
        uLightColor: { value: new THREE.Color(0xffe8c8) },
        uGlow: { value: new THREE.Color(0x2a3d50) },
        uGlowGain: { value: 0.35 }
      },
      vertexShader: ROCK_VERT,
      fragmentShader: ROCK_FRAG,
      side: THREE.DoubleSide
    })

    this.rocks = new THREE.InstancedMesh(geo, this.rockMat, this.maxRocks)
    this.rocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.rocks.frustumCulled = false
    this.rocks.count = 0
    this.group.add(this.rocks)

    this._m = new THREE.Matrix4()
    this._q = new THREE.Quaternion()
    this._v = new THREE.Vector3()
    this._s = new THREE.Vector3()
    this._activeCluster = null
    // 贴身碎石：陨石带里的岩石在 3240 半径的环上散开，密度其实很低，
    // 光靠它们近景永远是空的。这里固定 26 颗「掠过镜头」的碎石，按 1200 单位
    // 一格重排一次（在可视距离之外跳格，看不到突变）。
    this._rockAnchor = new THREE.Vector3(1e9, 0, 0)
    this._localRocks = []
  }

  rebuildLocalRocks (pos, forward) {
    this._rockAnchor.copy(pos)
    const rand = mulberry32(Math.floor(pos.x * 0.017 + pos.z * 0.031) >>> 0)
    const fwd = forward ? forward.clone().normalize() : new THREE.Vector3(0, 0, -1)
    this._localRocks = []
    for (let i = 0; i < 30; i++) {
      // 方向偏向前半球：随机球面方向与船头方向混合，保证有岩石真的从镜头边掠过
      const dir = new THREE.Vector3().randomDirection()
        .multiplyScalar(0.6)
        .add(fwd.clone().multiplyScalar(0.9))
        .normalize()
      const d = 200 + Math.pow(rand(), 0.7) * 950
      const p = pos.clone().add(dir.multiplyScalar(d))
      this._localRocks.push({
        pos: p,
        scale: 1.1 + rand() * 4.2,
        rot: new THREE.Euler(rand() * TAU, rand() * TAU, rand() * TAU)
      })
    }
  }

  updateRocks (shipPos, dt, forward) {
    // 贴地飞行时把近景碎岩关掉：行星表面已经有自己的地形和植被，
    // 几十单位大的陨石飘在 200 单位外只会毁掉整个地表场景
    if (this.suppress) { this.rocks.count = 0; this.solids.length = 0; return }
    // 每 0.25s 重选最近的一条带，避免每帧遍历
    this._nearT -= dt
    if (this._nearT <= 0) {
      this._nearT = 0.25
      let best = null
      let bd = Infinity
      for (const c of this.clusters) {
        const d = c.center.distanceTo(shipPos)
        if (d < bd) { bd = d; best = c }
      }
      this._activeCluster = best
      this._activeDist = bd
    }
    const c = this._activeCluster
    if (!c || this._activeDist > 9000) { this.rocks.count = 0; return }

    if (shipPos.distanceTo(this._rockAnchor) > 60000) this.rebuildLocalRocks(shipPos, forward)

    // 岩石只在带附近才实体化，远处交给点云
    const near = clamp(1 - (this._activeDist - c.radius) / 6000, 0, 1)
    const n = Math.floor(c.rocks.length * (0.25 + near * 0.75))
    this.solids.length = 0
    let si = 0
    for (let i = 0; i < n; i++) {
      const r = c.rocks[i]
      if (r.seed === undefined) {
        r.seed = Math.random() * 100
        r.hpMax = 22 + r.s * 20
        r.hp = r.hpMax
        r.kind = ORE_KINDS[Math.floor(Math.random() * ORE_KINDS.length)]
      }
      // 击碎后 90 秒在带里重新凝聚一块（否则打完就空了）
      if (r.dead) {
        if (this.time > r.deadAt) {
          r.dead = false
          r.hp = r.hpMax
        } else {
          this._s.setScalar(0)
          this._m.compose(this._v.set(0, 0, 0), this._q.identity(), this._s)
          this.rocks.setMatrixAt(i, this._m)
          continue
        }
      }
      this._v.set(Math.cos(r.a) * r.rr, r.y, Math.sin(r.a) * r.rr)
        .applyQuaternion(c.tilt)
        .add(c.center)
      this._q.setFromEuler(r.rot)
      const sc = r.s * (0.6 + near * 0.8)
      this._s.setScalar(sc)
      this._m.compose(this._v, this._q, this._s)
      this.rocks.setMatrixAt(i, this._m)
      this._seeds[i] = r.seed
      this._pushSolid(si++, this._v.x, this._v.y, this._v.z, sc * 1.06, r)
    }

    // 贴身碎石接在后面
    let total = n
    for (let i = 0; i < this._localRocks.length && total < this.maxRocks; i++) {
      const r = this._localRocks[i]
      if (r.seed === undefined) {
        r.seed = Math.random() * 100
        r.hpMax = 20 + r.scale * 16
        r.hp = r.hpMax
        r.kind = ORE_KINDS[Math.floor(Math.random() * ORE_KINDS.length)]
      }
      if (r.dead) {
        this._s.setScalar(0)
        this._m.compose(this._v.set(0, 0, 0), this._q.identity(), this._s)
        this.rocks.setMatrixAt(total, this._m)
        this._seeds[total] = r.seed
        total++
        continue
      }
      this._q.setFromEuler(r.rot)
      this._s.setScalar(r.scale)
      this._m.compose(r.pos, this._q, this._s)
      this.rocks.setMatrixAt(total, this._m)
      this._seeds[total] = r.seed
      this._pushSolid(si++, r.pos.x, r.pos.y, r.pos.z, r.scale * 1.06, r)
      total++
    }
    this.rocks.count = total
    this.rocks.instanceMatrix.needsUpdate = true
    if (this.rocks.geometry.attributes.aSeed) this.rocks.geometry.attributes.aSeed.needsUpdate = true
  }

  _pushSolid (i, x, y, z, r, ref) {
    let s = this._solidPool[i]
    if (!s) {
      s = { pos: new THREE.Vector3(), r: 0, ref: null }
      this._solidPool[i] = s
    }
    s.pos.set(x, y, z)
    s.r = r
    s.ref = ref
    this.solids.push(s)
  }

  // ── 撞击检测 ──────────────────────────────────────────────────────────
  // 只对"贴身碎石"判定：带里的点云是纯视觉，岩石实例数量太多且远处不该有碰撞。
  // 返回穿透深度与外推法线，交给 Game 推出去。
  collide (pos, radius = 3.4) {
    if (!this._localRocks || !this._localRocks.length) return null
    let best = null
    for (const r of this._localRocks) {
      if (r.dead) continue
      const dx = pos.x - r.pos.x
      const dy = pos.y - r.pos.y
      const dz = pos.z - r.pos.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const rr = r.scale * 0.92 + radius
      if (d >= rr) continue
      const depth = rr - d
      if (best && depth <= best.depth) continue
      const inv = d > 1e-4 ? 1 / d : 0
      best = {
        rock: r,
        depth,
        normal: d > 1e-4
          ? new THREE.Vector3(dx * inv, dy * inv, dz * inv)
          : new THREE.Vector3(0, 1, 0)
      }
    }
    return best
  }

  // ── 炮击：射线 - 球求交 ───────────────────────────────────────────────
  // 只对当前实体化的岩石（最多 140 块）判定，弹速 6200 足够快，按瞬时射线算即可。
  rayHit (origin, dir, maxDist = 1800) {
    let bestT = maxDist
    let best = null
    const ox = origin.x, oy = origin.y, oz = origin.z
    for (const s of this.solids) {
      const dx = s.pos.x - ox, dy = s.pos.y - oy, dz = s.pos.z - oz
      // 投影到射线上
      const t = dx * dir.x + dy * dir.y + dz * dir.z
      if (t < 4 || t > bestT) continue
      const px = dx - dir.x * t, py = dy - dir.y * t, pz = dz - dir.z * t
      const d2 = px * px + py * py + pz * pz
      const r2 = s.r * s.r
      if (d2 > r2) continue
      // 进入球面的那个解
      const back = Math.sqrt(Math.max(0, r2 - d2))
      const tHit = Math.max(2, t - back)
      if (tHit < bestT) { bestT = tHit; best = s }
    }
    return best
  }

  /** 打中一块岩石：扣血、迸碎屑；血量归零则击毁并掉矿 */
  hitRock (solid, dmg) {
    const r = solid.ref
    if (!r || r.dead) return null
    r.hp -= dmg
    const color = r.kind ? r.kind.color : 0xffc27a
    if (r.hp > 0) {
      this.spawnBurst(solid.pos, color, 5, 0.55)
      return { destroyed: false, kind: r.kind, pos: solid.pos }
    }
    r.dead = true
    r.deadAt = this.time + 90
    this.spawnBurst(solid.pos, 0xffb070, 26, 1)
    this.spawnBurst(solid.pos, color, 12, 0.8)
    // 掉 2~3 块矿
    const n = 2 + Math.floor(Math.random() * 2)
    for (let i = 0; i < n; i++) {
      this.spawnShard(solid.pos, solid.r, r.kind)
    }
    return { destroyed: true, kind: r.kind, pos: solid.pos.clone() }
  }

  spawnShard (pos, rockR, kind) {
    const g = new THREE.IcosahedronGeometry(0.55, 1)
    let mesh = this._pickupPool.pop()
    if (!mesh) {
      mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: kind.color }))
      this.group.add(mesh)
    }
    mesh.geometry = g
    mesh.material.color.setHex(kind.color)
    mesh.visible = true
    const dir = new THREE.Vector3().randomDirection()
    mesh.position.copy(pos).addScaledVector(dir, rockR * 0.9)
    this.pickups.push({
      mesh,
      pos: mesh.position.clone(),
      vel: dir.multiplyScalar(1.2 + Math.random() * 2.4),
      kind,
      fuel: kind.fuel * 0.35,
      life: 26 + Math.random() * 6,
      spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(2.2)
    })
  }

  spawnBurst (pos, color, count, scale = 1) {
    const p = this.bursts.find(b => b.life <= 0)
    const burst = p || {
      points: null,
      pos: new THREE.Vector3(),
      vel: null,
      life: 0,
      max: 0.1,
      color: new THREE.Color()
    }
    if (!burst.points) {
      const N = 60
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3))
      const mat = new THREE.PointsMaterial({
        size: 1.5, transparent: true, opacity: 1, depthWrite: false,
        blending: THREE.AdditiveBlending, color: 0xffffff
      })
      burst.points = new THREE.Points(geo, mat)
      burst.points.frustumCulled = false
      burst.vel = new Float32Array(N * 3)
      burst.count = N
      this.group.add(burst.points)
      this.bursts.push(burst)
    }
    const n = Math.min(count, burst.count)
    const arr = burst.points.geometry.attributes.position.array
    const vel = burst.vel
    for (let i = 0; i < n; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(scale * (2 + Math.random() * 9))
      arr[i * 3] = pos.x
      arr[i * 3 + 1] = pos.y
      arr[i * 3 + 2] = pos.z
      vel[i * 3] = d.x
      vel[i * 3 + 1] = d.y
      vel[i * 3 + 2] = d.z
    }
    for (let i = n; i < burst.count; i++) {
      arr[i * 3 + 1] = 1e6
    }
    burst.points.geometry.attributes.position.needsUpdate = true
    burst.points.material.color.setHex(color)
    burst.points.material.size = 1.1 + scale * 1.1
    burst.life = 0.45 + scale * 0.35
    burst.max = burst.life
    burst.points.visible = true
  }

  /** 捡起身边的碎矿：返回获得的燃料/矿物 */
  collect (shipPos, range = 48) {
    let got = null
    for (const p of this.pickups) {
      if (p.life <= 0) continue
      if (p.mesh.position.distanceTo(shipPos) > range) continue
      p.life = 0
      p.mesh.visible = false
      this._pickupPool.push(p.mesh)
      got = { fuel: p.fuel, kind: p.kind }
      break
    }
    return got
  }

  // ── 富矿 ──────────────────────────────────────────────────────────────
  buildDeposits () {
    const geo = new THREE.IcosahedronGeometry(1, 1)
    const rand = mulberry32(0x2f71c3)
    let id = 0

    for (const cluster of this.clusters) {
      // 主带矿多，其他带 2~3 处
      const n = cluster.id === 'main-belt' ? 5 : 3
      for (let k = 0; k < n; k++) {
        const kind = ORE_KINDS[Math.floor(rand() * ORE_KINDS.length)]
        const a = rand() * TAU
        const rr = cluster.radius * (0.82 + rand() * 0.28)
        const pos = new THREE.Vector3(Math.cos(a) * rr, (rand() - 0.5) * cluster.thickness * 1.6, Math.sin(a) * rr)
          .applyQuaternion(cluster.tilt)
          .add(cluster.center)

        const scale = (cluster.id === 'main-belt' ? 4.5 : 7) + rand() * 5
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uColor: { value: new THREE.Color(0x6e6558) },
            uLightDir: { value: new THREE.Vector3(1, 0.4, 0.2).normalize() },
            uLightColor: { value: new THREE.Color(0xffe8c8) },
            uGlow: { value: new THREE.Color(kind.color) },
            uGlowGain: { value: 0.9 }
          },
          vertexShader: ROCK_VERT,
          fragmentShader: ROCK_FRAG
        })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.position.copy(pos)
        mesh.scale.setScalar(scale)
        mesh.rotation.set(rand() * TAU, rand() * TAU, rand() * TAU)
        this.group.add(mesh)

        const halo = new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTexture(kind.color),
          color: 0xffffff,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.85
        }))
        halo.position.copy(pos)
        halo.scale.setScalar(scale * 9)
        this.group.add(halo)

        this.deposits.push({
          id: 'ore-' + (id++),
          kind,
          name: kind.name,
          pos: pos.clone(),
          mesh,
          halo,
          scale,
          ore: cluster.id === 'main-belt' ? 1 : 2,
          oreMax: cluster.id === 'main-belt' ? 1 : 2,
          hardness: kind.hardness,
          depleted: false,
          cluster: cluster.label
        })
      }
    }
  }

  // 最近的可开采矿体（缓存 0.12s，避免每帧 90 次距离计算）
  nearest (pos, dt = 0) {
    this._nearT2 = (this._nearT2 ?? 0) - dt
    if (this._nearCache && this._nearT2 > 0) {
      const d = this._nearCache.pos.distanceTo(pos)
      return d < 150 ? { dep: this._nearCache, dist: d } : null
    }
    this._nearT2 = 0.12
    let best = null
    let bd = 150
    for (const d of this.deposits) {
      if (d.depleted) continue
      const dist = d.pos.distanceTo(pos)
      if (dist < bd) { bd = dist; best = d }
    }
    this._nearCache = best
    return best ? { dep: best, dist: bd } : null
  }

  // 采一块：返回获得的燃料百分比
  mine (dep) {
    if (!dep || dep.depleted) return 0
    dep.ore -= 1
    dep.mesh.scale.multiplyScalar(0.88)
    dep.halo.material.opacity = 0.45
    if (dep.ore <= 0) {
      dep.depleted = true
      dep.mesh.material.uniforms.uGlowGain.value = 0.06
      dep.halo.visible = false
      dep.mesh.scale.multiplyScalar(0.7)
    }
    return dep.kind.fuel
  }

  // ── 每帧 ──────────────────────────────────────────────────────────────
  update (dt, shipPos, lightDir, lightColor, forward) {
    this.time += dt
    this.updateRocks(shipPos, dt, forward)

    if (lightDir) {
      this.rockMat.uniforms.uLightDir.value.copy(lightDir).normalize()
      if (lightColor) this.rockMat.uniforms.uLightColor.value.copy(lightColor)
    }

    // 矿体呼吸
    const pulse = 0.75 + 0.25 * Math.sin(this.time * 2.2)
    for (const d of this.deposits) {
      if (d.depleted) continue
      d.halo.material.opacity = 0.45 + 0.4 * pulse
      d.halo.scale.setScalar(d.scale * (8.2 + pulse * 1.6))
      d.mesh.material.uniforms.uGlowGain.value = 0.65 + 0.4 * pulse
    }

    // 击碎后的矿块：缓慢飘散、自转，飞到身边自动收入货舱
    for (const p of this.pickups) {
      if (p.life <= 0) continue
      p.life -= dt
      p.pos.addScaledVector(p.vel, dt)
      p.mesh.position.copy(p.pos)
      p.mesh.rotation.x += p.spin.x * dt
      p.mesh.rotation.y += p.spin.y * dt
      p.mesh.rotation.z += p.spin.z * dt
      const k = p.life < 5 ? p.life / 5 : 1
      p.mesh.scale.setScalar(0.55 + 0.45 * k)
      if (p.life <= 0) {
        p.mesh.visible = false
        this._pickupPool.push(p.mesh)
      }
    }

    // 迸溅碎屑
    for (const b of this.bursts) {
      if (b.life <= 0) { if (b.points) b.points.visible = false; continue }
      b.life -= dt
      const arr = b.points.geometry.attributes.position.array
      const vel = b.vel
      for (let i = 0; i < b.count; i++) {
        if (arr[i * 3 + 1] > 5e5) continue
        arr[i * 3] += vel[i * 3] * dt
        arr[i * 3 + 1] += vel[i * 3 + 1] * dt
        arr[i * 3 + 2] += vel[i * 3 + 2] * dt
        vel[i * 3] *= 1 - dt * 2.4
        vel[i * 3 + 1] *= 1 - dt * 2.4
        vel[i * 3 + 2] *= 1 - dt * 2.4
      }
      b.points.geometry.attributes.position.needsUpdate = true
      b.points.material.opacity = Math.max(0, b.life / b.max)
      if (b.life <= 0) b.points.visible = false
    }
  }

  snapshot () {
    return this.deposits.filter(d => !d.depleted).length
  }
}