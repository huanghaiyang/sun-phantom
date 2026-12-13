import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'
import { TAU, clamp, LY } from './constants.js'
import { createAtmosphere, createRing, createHalo } from './PlanetVisual.js'
import { atmoSpecForArchetype, rgbOf } from './AtmoData.js'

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

const PLANET_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec3 vObj;
  varying vec3 vN;
  varying vec3 vW;
  void main () {
    vObj = normalize(position);
    // 世界空间法线：uSunDir / 视线都在世界空间，混用视图空间会让晨昏线跑到错的地方，
    // 球看起来就"没有体积"（明暗不跟着日照走）
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const PLANET_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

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
	#include <logdepthbuf_fragment>

    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vW);
    vec3 L = normalize(uSunDir);
    vec3 p = vObj * 2.2 + uSeed * vec3(13.1, 7.7, 3.3);
    float h = fbm3(p);
    vec3 base;
    float height = 0.5;   // 云顶 / 地形高度（0..1），用来做明暗起伏
    float cloud = 0.0;

    if (uGas > 0.5) {
      // 气态：两层域扭曲驱动纬向条带，条带本身也有"云顶高度"
      float lat = vObj.y;
      float w1 = fbm3(vec3(p.x * 0.45, p.y * 2.6, p.z * 0.45));
      float w2 = fbm3(vec3(p.x * 1.7 + w1 * 1.3, p.y * 5.2, p.z * 1.7 - w1));
      float warp = w1 * 0.30 + w2 * 0.10;
      float bands = sin(lat * 11.0 + warp * 3.2) * 0.5 + 0.5;
      float fine = fbm3(vec3(p.x * 0.9, (lat + warp * 0.2) * 9.0, p.z * 0.9)) * 0.5 + 0.5;
      base = mix(uColA, uColB, smoothstep(0.12, 0.88, bands));
      base = mix(base, uColC, smoothstep(0.40, 0.96, fine) * 0.75);
      height = fine * 0.62 + (w2 * 0.5 + 0.5) * 0.38;
      cloud = smoothstep(0.52, 0.94, fine);
      // 极区雾化：没有这条，条纹会一直贴到极点，球立刻变成贴图球
      float polarHaze = smoothstep(0.52, 1.0, abs(lat));
      base = mix(base, mix(uAtmo, vec3(0.62, 0.66, 0.72), 0.45), polarHaze * 0.40);
    } else {
      float elev = h * 0.5 + 0.5;
      // 山脊：|噪声| 取反，比纯 fbm 更有"隆起"的形体
      float ridge = 1.0 - abs(fbm3(p * 1.9 + 4.3));
      ridge = pow(ridge, 2.2);
      base = mix(uColA, uColB, smoothstep(0.30, 0.80, elev));
      base = mix(base, uColC, smoothstep(0.55, 0.95, ridge) * 0.38);
      // 极冠
      float polar = smoothstep(0.70, 0.94, abs(vObj.y) + h * 0.10);
      base = mix(base, vec3(0.90, 0.95, 1.0), polar * uIce);
      // 高地亮、盆地暗：单靠噪声没有高度差，球会显得平
      base *= 0.58 + 0.68 * elev;
      base *= mix(1.0, 0.70, smoothstep(0.46, 0.12, elev));
      // 高频颗粒：贴图/大尺度噪声之外再压一层碎屑，避免表面像塑料
      float grain = fbm3(vObj * 19.0 + uSeed * 3.7);
      base *= 1.0 + grain * 0.13;
      height = elev * 0.68 + ridge * 0.32;
    }

    // ── 光照：这是"体积感"的来源 ────────────────────────────────────
    float ndl = dot(N, L);
    // 极窄的 wrap：晨昏线略微柔化，但明暗必须拉开，否则整个球是"一片灰"
    float diff = clamp((ndl + 0.06) / 1.06, 0.0, 1.0);
    float day = smoothstep(-0.08, 0.26, ndl);
    float mu = max(dot(N, V), 0.0);

    // 云顶/地形自阴影：凸起处背光面压暗，形成明暗斑驳
    float selfShade = 1.0 - 0.45 * smoothstep(0.28, 0.95, height) * diff;

    vec3 col = base * uStarColor * (0.020 + 1.16 * pow(diff, 1.30)) * selfShade;
    // 夜面/背光面补光：远处回望行星时它是背光的，全靠这一项才看得见是个球，
    // 否则屏幕上只剩大气外晕那圈"细彩圈"（外晕贴图本身是环形的）。
    col += base * vec3(0.030, 0.042, 0.068) * (0.55 + 0.45 * selfShade);

    // 明暗交界带：大气把光侧向散射过来，形成一条暖带（半球感的关键）
    float term = smoothstep(0.50, 0.06, diff) * smoothstep(0.005, 0.22, diff);
    col += base * uAtmo * term * 0.42 * (0.35 + 0.65 * mu);

    // 大气 rim：逆光侧更亮，正对镜头薄
    float rimW = pow(1.0 - mu, 3.0);
    float back = smoothstep(0.40, -0.50, ndl);
    col += uAtmo * rimW * (0.16 + 0.40 * day) * (0.55 + 1.05 * back) * (0.75 + uRough * 0.35);

    // 视向边缘压暗：球面法线转到侧向时自然变暗，强化球体厚度
    col *= 0.66 + 0.34 * pow(mu, 0.30);
    // 夜侧极淡的大气轮廓：没有这条，暗面会被背景吃掉，球像缺了半边
    col += uAtmo * pow(1.0 - mu, 4.5) * 0.055;

    // 气态行星：宽而弱的云顶高光
    if (uGas > 0.5) {
      vec3 H = normalize(L + V);
      float sp = pow(max(dot(N, H), 0.0), 16.0) * (0.04 + 0.07 * cloud);
      col += uStarColor * sp;
    }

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
    this.pool = stars          // 可抵达的全部恒星（含 Hipparcos 星表，加载后由 Game 注入）
    this.specs = new Map()
    this.built = new Map()      // starId -> { group, planets, star }
    this.order = []
    this.ringTex = null
    this.time = 0
    this._lastShip = new THREE.Vector3()

    for (const s of stars) this.specs.set(s.id, this.generate(s))
  }

  /** 星表加载完成后把整张星表接进来（10000 颗都能跃迁、都能生成行星系） */
  setPool (list) {
    if (list && list.length) this.pool = list
  }

  /** 该恒星的行星系规格，未生成过就按 HIP 编号现生成一份（确定性，谁都一样） */
  specFor (star) {
    if (!star) return null
    let spec = this.specs.get(star.id)
    if (!spec) {
      spec = this.generate(star)
      this.specs.set(star.id, spec)
    }
    return spec
  }

  /**
   * 跃迁到这颗恒星时该停在多远。
   * 星表星系是按"船尺度"做的（行星轨道 900~9200 单位），而 1.35 AU 是 4.3e10 单位 ——
   * 按老参数落点，玩家会停在离整个星系四百万倍远的地方，眼前除了黑就是黑。
   * 这里按该星系最外圈行星轨道给出落点，落在行星系里面。
   */
  arrivalRadius (star) {
    const spec = this.specFor(star)
    if (!spec || !spec.planets.length) return 4200
    let outer = 900
    for (const p of spec.planets) outer = Math.max(outer, p.orbit * (1 + p.ecc))
    return clamp(outer * 2.4, 2600, 11000)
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
      // 第三色只做同色系偏移：以前是 +0.55 色相（橙配蓝紫），近看像涂料泼在大理石上
      const colC = new THREE.Color().setHSL((hue + 0.08 + rand() * 0.12) % 1, sat * 0.75, type === 'lava' ? 0.50 : 0.26 + rand() * 0.16)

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
    const spec = this.specFor(star)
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

      // 程序化行星按"体型原型"取大气：热木星/海洋行星/熔岩世界各自的 β、标高、
// 云顶都不同，所以银河里任意一颗行星的大气都不是同一套系数复制出来的。
      const radiusKm = (p.radiusKm || p.radius * 80)
      const physical = atmoSpecForArchetype(p.type || (p.gas ? 'gas' : 'rock'), radiusKm, p.tempK || 288)
      const shellH = physical ? clamp((physical.scaleHeightKm * 3.3) / Math.max(radiusKm, 1), 0.02, 0.22) : 0.05
      const atmo = createAtmosphere(p.radius * (1 + shellH), physical ? rgbOf(physical.skyRGB) : p.atmo, {
        strength: p.gas ? 0.78 : 0.58,
        power: p.gas ? 3.0 : 3.4,
        planetRadius: p.radius,
        physical
      })
      orbitHolder.add(atmo)

      // 外晕：贴在球心，球挡住中心只留一圈柔光，给"这是一颗球"一个轮廓
      const halo = createHalo(p.radius, p.atmo, {
        strength: p.gas ? 0.62 : 0.46,
        scale: 1.30
      })
      orbitHolder.add(halo)

      let ring = null
      if (p.ring) {
        if (!this.ringTex) this.ringTex = ringTexture()
        ring = createRing(p.radius * 1.45, p.radius * 2.4, this.ringTex, { opacity: 0.68, planetRadius: p.radius })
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

      bodies.push({ data: p, mesh, mat, atmo, halo, ring, moons, orbitHolder })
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
    const tmp2 = new THREE.Vector3()
    const tmp3 = new THREE.Vector3()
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

        // 行星世界坐标：位置刚改过，得先刷自己的世界矩阵，否则拿到的是上一帧
        b.mesh.updateWorldMatrix(true, false)
        const mw = b.mesh.getWorldPosition(tmp2)

        // 环阴影要用世界坐标：环上背光的一段由行星压暗
        if (b.ring) b.ring.material.uniforms.uPlanetCenter.value.copy(mw)

        // 光照方向：从行星指向它自己的恒星。必须用世界坐标算
        // （着色器里的法线和视线都在世界空间，用局部差会整体偏掉一个倾角）
        tmp.copy(starPos).sub(mw)
        if (tmp.lengthSq() < 1e-6) tmp.set(1, 0, 0)
        tmp.normalize()
        b.mat.uniforms.uSunDir.value.copy(tmp)
        b.atmo.material.uniforms.uSunDir.value.copy(tmp)
        if (b.ring) b.ring.material.uniforms.uSunDir.value.copy(tmp)

        // 外晕跟着球心走：玩家在受光面时更亮，背光侧只留一点（大气前向散射）
        if (b.halo) {
          b.halo.position.copy(b.mesh.position)
          tmp3.copy(shipPos).sub(mw).normalize()
          const facing = Math.max(0, tmp3.dot(tmp))
          // 外晕贴图是"环"（内径 0.769R）：球只剩几个像素时，这圈环就变成
          // 屏幕上一根细彩色圆圈。按视半径把远处的外晕和环一起收掉。
          const camDist = mw.distanceTo(shipPos)
          const pxR = (p.radius / Math.max(camDist, 1)) * 686
          // 外晕贴图是"环"形状：行星只剩二三十像素时，这圈环比球本身还显眼，
          // 屏幕上就是一根细彩色圆圈（看着像线框）。小到这一步就整体收掉。
          const visT = clamp((pxR - 30.0) / 25.0, 0, 1)
          // 背光时外晕必须几乎消失：环状贴图在背光行星上会变成一圈孤零零的亮环
          b.halo.material.opacity = b.halo.userData.strength * (0.15 + 0.85 * facing) * visT
          b.halo.visible = visT > 0.01
          if (b.ring) b.ring.visible = pxR > 14.0
        }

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
    const list = this.pool || this.stars
    let best = null
    let bd = Infinity
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const d = s.pos.distanceToSquared(pos)
      if (d < bd) { bd = d; best = s }
    }
    return best ? { star: best, dist: Math.sqrt(bd) } : null
  }

  // HUD 用：当前所在星系的行星清单
  snapshot (shipPos) {
    const near = this.nearestStar(shipPos)
    if (!near || near.dist > 14000) return null
    const entry = this.built.get(near.star.id)
    const spec = this.specFor(near.star)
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