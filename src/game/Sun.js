import * as THREE from 'three'
import { SUN_RADIUS, TAU, clamp } from './constants.js'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

const surfaceVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec3 vNormalW;
  varying vec3 vPosW;
  varying vec3 vLocal;
  void main () {
    vLocal = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const surfaceFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform float uTime;
  uniform float uActivity;
  uniform float uPhantom;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  varying vec3 vLocal;
  ${NOISE_GLSL}

  float fbm (vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 5; i++) {
      s += a * snoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return s;
  }

  float fbm3 (vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 3; i++) {
      s += a * snoise(p);
      p *= 2.07;
      a *= 0.48;
    }
    return s;
  }

  void main () {
	#include <logdepthbuf_fragment>

    vec3 p = normalize(vLocal);
    vec3 viewDir = normalize(cameraPosition - vPosW);
    float mu = clamp(dot(normalize(vNormalW), viewDir), 0.0, 1.0);

    // 米粒组织：高频对流胞 + 慢速超米粒组织
    float gran = fbm3(p * 22.0 + vec3(0.0, uTime * 0.36, uTime * 0.18));
    float superg = fbm3(p * 6.5 + vec3(uTime * 0.045, uTime * 0.02, 0.0));
    float fine = snoise(p * 52.0 + vec3(uTime * 0.9));

    // 黑子群：低频场 + 阈值
    float field = fbm(p * 4.4 + vec3(uTime * 0.008, 0.0, 0.0));
    float umbra = smoothstep(0.44, 0.60, field);
    float penumbra = smoothstep(0.22, 0.46, field);
    // 磁网络亮斑
    float network = smoothstep(0.28, 0.60, field) * (1.0 - umbra);

    // 米粒之间的暗缝：gran 的零交叉处压暗，日面才有"沸腾"的颗粒感，
    // 而不是一块均匀的橙色塑料
    float lanes = smoothstep(0.02, 0.30, abs(gran));
    float heat = 0.52 + 0.46 * gran + 0.26 * superg + 0.09 * fine;
    heat *= mix(0.72, 1.0, lanes);
    heat += network * 0.34 + uActivity * 0.18;
    heat *= (1.0 - 0.74 * umbra) * (1.0 - 0.18 * penumbra);

    // 边缘昏暗（limb darkening）
    float limb = 0.34 + 0.66 * pow(mu, 0.55);

    vec3 deep  = vec3(0.50, 0.045, 0.002);
    vec3 mid   = vec3(1.00, 0.26, 0.020);
    vec3 hot   = vec3(1.00, 0.60, 0.160);
    vec3 white = vec3(1.00, 0.90, 0.660);

    vec3 col = mix(deep, mid, smoothstep(0.15, 0.70, heat));
    col = mix(col, hot, smoothstep(0.62, 1.00, heat));
    col = mix(col, white, smoothstep(0.98, 1.28, heat));

    // 曝光：高到 ACES 一压就成白饼，日面必须留住橙红与米粒对比
    col *= heat * 1.18 * limb;
    col += vec3(1.0, 0.42, 0.10) * pow(1.0 - mu, 2.6) * 0.55; // 色球层边缘
    // 边缘的针状体（spicules）：一圈毛茸茸的亮边，日面才不像贴上去的圆片
    float rim = pow(1.0 - mu, 7.0);
    float spic = 0.55 + 0.45 * snoise(vec3(p.x * 120.0, p.y * 90.0, p.z * 120.0 + uTime * 0.5));
    col += vec3(1.0, 0.50, 0.16) * rim * spic * 0.95 * (0.5 + 0.7 * uActivity);

    // ── 幻象：偏冷、发灰、带扫描撕裂 ──
    if (uPhantom > 0.01) {
      col = mix(col, vec3(dot(col, vec3(0.33))) * vec3(0.82, 0.95, 1.22), uPhantom * 0.20);
      float band = sin((p.y * 7.0 + uTime * 0.35) * 6.2831);
      float tear = smoothstep(0.94, 1.0, band) * uPhantom;
      col *= 1.0 - tear * 0.75;
      float scan = 0.97 + 0.03 * sin(p.y * 34.0 - uTime * 2.2);
      col *= mix(1.0, scan, uPhantom);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`

// 重影层：同一套日面着色，但输出带 uGhostOpacity 的半透明副本
const ghostFrag = surfaceFrag
  .replace('uniform float uPhantom;', 'uniform float uPhantom;\n  uniform float uGhostOpacity;')
  .replace('gl_FragColor = vec4(col, 1.0);', 'gl_FragColor = vec4(col * uGhostOpacity, uGhostOpacity);')

const coronaVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLocal;
  varying vec3 vSunPos;
  void main () {
    vLocal = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vP = wp.xyz;
    vSunPos = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const coronaFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uRadius;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLocal;
  varying vec3 vSunPos;
  ${NOISE_GLSL}
  void main () {
	#include <logdepthbuf_fragment>

    // 用视线到日心的最近距离（碰撞参数）计算径向衰减，避免球壳边缘露出硬边
    vec3 sunC = vSunPos;                     // 日心世界坐标（幻象会飘移）
    vec3 ro = cameraPosition - sunC;
    vec3 rd = normalize(vP - cameraPosition);
    float tc = -dot(ro, rd);
    vec3 closest = ro + rd * tc;
    float b = length(closest);
    float x = max(b / uRadius, 1.0);

    float inner = pow(1.0 / x, 3.2);
    float outer = pow(1.0 / x, 1.6);
    float glow = inner * 0.92 + outer * 0.10;

    vec3 p = normalize(vLocal);
    // 日冕流光：三条不同角频率的条纹叠加，缓慢漂移 → 不是一圈死光
    float a0 = atan(p.y, p.x);
    float s1 = 0.5 + 0.5 * sin(a0 * 6.0 + sin(a0 * 2.3 + uTime * 0.12) * 2.2 + uTime * 0.04);
    float s2 = 0.5 + 0.5 * sin(a0 * 14.0 - uTime * 0.07);
    float s3 = 0.5 + 0.5 * sin(a0 * 27.0 + uTime * 0.11);
    float streak = 0.70 + 0.55 * (pow(s1, 2.0) * 0.6 + pow(s2, 3.0) * 0.3 + pow(s3, 4.0) * 0.18);
    streak *= 0.92 + 0.16 * snoise(vec3(p.x * 20.0, p.y * 26.0, p.z * 20.0 + uTime * 0.05));

    vec3 col = mix(vec3(1.0, 0.38, 0.07), vec3(1.0, 0.94, 0.78), clamp(glow * 1.8, 0.0, 1.0));
    float a = glow * streak * uIntensity;
    // 摄影机钻进日冕壳内时整层淡出：从壳里往外看，角向条纹会变成一片片
    // 硬边三角楔子糊在日面上（3~4R 处尤其明显），远不如只看光球干净
    float camR = length(cameraPosition - sunC);
    a *= smoothstep(6.2 * uRadius, 8.4 * uRadius, camR);
    if (a < 0.002) discard;
    gl_FragColor = vec4(col * a, a);
  }
`

const loopVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  void main () {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	#include <logdepthbuf_vertex>

  }
`

const loopFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uOpacity;
  uniform float uHead;
  varying vec2 vUv;
  void main () {
	#include <logdepthbuf_fragment>

    float head = 1.0 - smoothstep(uProgress - uHead, uProgress, vUv.x);
    float tail = smoothstep(0.0, 0.06, vUv.x);
    float a = head * tail * uOpacity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor * a * 0.62, a * 0.85);
  }
`

// 星芒 / 光晕广告牌：一条会呼吸的放射光，让太阳在屏幕上"炸"起来
// （不是巨大 Sprite 盖点云那种用法，这里只有日面附近几倍半径，且贴在日心）
const raysVert = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  void main () {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	#include <logdepthbuf_vertex>

  }
`

const raysFrag = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uActivity;
  varying vec2 vUv;
  void main () {
	#include <logdepthbuf_fragment>

    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    // 平面半径 = 6 个太阳半径：换算成"以日半径为单位"的半径
    float rr = r * 6.0;
    if (rr < 1.01) discard;

    // 角向高斯光束：用"到最近辐条的角度差"来定义，而不是 |y| 条形 ——
    // 条形在高分辨率下边缘是硬的，屏幕上会变成一块块糊在日面上的平光带
    float ang = atan(p.y, p.x) - uTime * 0.012;
    float da6 = abs(mod(ang + 0.5236, 1.0472) - 0.5236);   // 六等分（60°）
    float da3 = abs(mod(ang + 1.0472, 2.0944) - 1.0472);   // 三等分（120°）细长刺
    float beam6 = exp(-pow(da6 / 0.022, 2.0));
    float beam3 = exp(-pow(da3 / 0.009, 2.0));

    float t = clamp((rr - 1.0) / 5.0, 0.0, 1.0);
    float near = smoothstep(1.0, 1.32, rr);                // 光柱不压在日面上
    float long1 = pow(1.0 - t, 1.7);
    float long2 = pow(1.0 - t, 3.6);
    float glow = pow(1.0 - t, 6.0) * 0.28;                 // 贴着日面的整体辉光
    float beams = beam6 * 0.36 * long1 + beam3 * 0.30 * long2;

    float a = (beams + glow) * near * 0.5 * uIntensity * (0.85 + 0.35 * uActivity);
    vec3 col = mix(vec3(1.0, 0.34, 0.06), vec3(1.0, 0.80, 0.52), pow(1.0 - t, 3.0));
    gl_FragColor = vec4(col * a, a);
  }
`

function haloTexture (size = 512) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  // 中心挖空，避免把日面本身糊成一团白
  g.addColorStop(0.0, 'rgba(255,240,205,0)')
  g.addColorStop(0.115, 'rgba(255,225,180,0)')
  g.addColorStop(0.14, 'rgba(255,205,150,0.12)')
  g.addColorStop(0.18, 'rgba(255,185,115,0.26)')
  g.addColorStop(0.24, 'rgba(255,165,90,0.20)')
  g.addColorStop(0.32, 'rgba(255,145,65,0.13)')
  g.addColorStop(0.45, 'rgba(255,125,45,0.07)')
  g.addColorStop(0.62, 'rgba(255,105,30,0.035)')
  g.addColorStop(0.82, 'rgba(255,85,20,0.012)')
  g.addColorStop(1.0, 'rgba(255,60,0,0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export class Sun {
  constructor (scene) {
    this.scene = scene
    this.group = new THREE.Group()
    scene.add(this.group)

    this.rotation = 0
    this.rotationSpeed = (TAU / (25.38 * 86400)) * 5e5 * 0.06 // 目视自转速度
    this.activity = 0.35
    this.phantom = 0.45        // 幻象强度 0→1：越大越"不真实"（重影、撕裂、呼吸）
    this.phantomPulse = 1      // 呼吸系数，由外部按剧情/噪声驱动

    // ── 光球层 ──
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uActivity: { value: 0.35 }, uPhantom: { value: 0 } },
      vertexShader: surfaceVert,
      fragmentShader: surfaceFrag
    })
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 160, 110), this.material)
    this.mesh.name = 'photosphere'
    this.group.add(this.mesh)

    // ── 重影层：幻象发作时叠一层错位、半透明的日面 ──
    this.ghostMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uActivity: { value: 0.35 },
        uPhantom: { value: 0.6 },
        uGhostOpacity: { value: 0 }
      },
      vertexShader: surfaceVert,
      fragmentShader: ghostFrag,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    this.ghost = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS * 1.006, 72, 48), this.ghostMat)
    this.ghost.name = 'phantom-ghost'
    this.ghost.visible = false
    this.group.add(this.ghost)

    // ── 色球 / 日冕壳 ──
    this.coronaMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.85 },
        uRadius: { value: SUN_RADIUS }
      },
      vertexShader: coronaVert,
      fragmentShader: coronaFrag,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide
    })
    this.corona = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS * 5.4, 72, 48), this.coronaMat)
    this.corona.renderOrder = -1
    this.group.add(this.corona)

    // ── 远日冕辉光（广告牌） ──
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTexture(),
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      opacity: 0.9
    }))
    this.halo.scale.setScalar(SUN_RADIUS * 8)
    this.group.add(this.halo)

    // ── 星芒广告牌（每一帧朝向相机）──
    this.raysMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 1.0 },
        uActivity: { value: 0.35 }
      },
      vertexShader: raysVert,
      fragmentShader: raysFrag,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide
    })
    this.rays = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.raysMat)
    this.rays.scale.setScalar(SUN_RADIUS * 12)
    this.rays.renderOrder = 3
    this.rays.frustumCulled = false
    this.group.add(this.rays)

    // ── 光照 ──
    this.light = new THREE.PointLight(0xffe0b0, 2.3, 0, 0)
    this.group.add(this.light)

    this.loops = []
    this.loopGroup = new THREE.Group()
    this.group.add(this.loopGroup)

    // 日珥：贴近日面边缘的等离子拱
    for (let i = 0; i < 9; i++) this.addProminence()
  }

  /** 局部球面坐标 → 世界坐标（含自转） */
  surfacePoint (lon, lat, altitude = 0) {
    const r = SUN_RADIUS + altitude
    const cl = Math.cos(lat)
    const v = new THREE.Vector3(cl * Math.cos(lon), Math.sin(lat), cl * Math.sin(lon)).multiplyScalar(r)
    return v.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.rotation)
  }

  /** 生成一条等离子拱（日珥 / 耀斑环）：参数化圆弧，几何稳定 */
  createLoop (opts = {}) {
    const {
      lon = Math.random() * TAU,
      lat = (Math.random() - 0.5) * 1.1,
      span = 0.08 + Math.random() * 0.14,
      height = SUN_RADIUS * (0.16 + Math.random() * 0.34),
      color = new THREE.Color(1.0, 0.26, 0.05),
      radius = SUN_RADIUS * 0.014,
      head = 0.25
    } = opts

    const N = 26
    const pts = []
    for (let i = 0; i <= N; i++) {
      const s = i / N
      const th = s * 2 - 1
      const lift = Math.pow(Math.sin(Math.PI * s), 0.75) * height
      pts.push(this.surfacePoint(lon + span * th, lat + th * 0.015, lift))
    }
    const curve = new THREE.CatmullRomCurve3(pts)
    const geo = new THREE.TubeGeometry(curve, 64, Math.max(SUN_RADIUS * 0.006, radius), 8, false)
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: color.clone() },
        uProgress: { value: 0 },
        uOpacity: { value: 1 },
        uHead: { value: head }
      },
      vertexShader: loopVert,
      fragmentShader: loopFrag,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.userData.age = 0
    mesh.userData.life = 14 + Math.random() * 20
    mesh.userData.state = 'grow'
    this.loopGroup.add(mesh)
    this.loops.push(mesh)
    return mesh
  }

  addProminence () {
    const loop = this.createLoop({
      height: SUN_RADIUS * (0.12 + Math.random() * 0.22),
      span: 0.04 + Math.random() * 0.07,
      radius: SUN_RADIUS * (0.009 + Math.random() * 0.010),
      color: new THREE.Color(1.0, 0.22, 0.045),
      head: 0.4
    })
    loop.userData.life = 30 + Math.random() * 40
    return loop
  }

  /** 耀斑环：更亮、更高、更快 */
  flareLoop (lon, lat) {
    return this.createLoop({
      lon,
      lat,
      span: 0.04 + Math.random() * 0.06,
      height: SUN_RADIUS * (0.42 + Math.random() * 0.55),
      radius: SUN_RADIUS * 0.020,
      color: new THREE.Color(1.0, 0.34, 0.10),
      head: 0.16
    })
  }

  /** 相机引用：星芒广告牌要每帧朝向镜头 */
  setCamera (cam) {
    this.camera = cam
  }

  setPhantom (v, pulse) {
    this.phantom = clamp(v, 0, 1)
    if (pulse !== undefined) this.phantomPulse = clamp(pulse, 0, 1.4)
  }

  /** 幻象的视觉尺寸：它离得越远整体越大，屏幕上看起来才像"舷窗外那颗太阳" */
  setVisualScale (s) {
    if (!(s > 0)) return
    this.group.scale.setScalar(s)
    this.coronaMat.uniforms.uRadius.value = SUN_RADIUS * s
  }

  update (dt, elapsed) {
    this.rotation += this.rotationSpeed * dt
    this.mesh.rotation.y = this.rotation
    this.corona.rotation.y = this.rotation * 1.08

    this.material.uniforms.uTime.value = elapsed
    this.material.uniforms.uActivity.value = this.activity
    this.material.uniforms.uPhantom.value = this.phantom
    this.coronaMat.uniforms.uTime.value = elapsed
    this.coronaMat.uniforms.uIntensity.value = (0.8 + this.activity * 0.5) * (0.55 + 0.45 * this.phantomPulse)

    // 幻象：重影错位与呼吸
    if (this.phantom > 0.02) {
      this.ghost.visible = true
      this.ghostMat.uniforms.uTime.value = elapsed
      this.ghostMat.uniforms.uActivity.value = this.activity
      this.ghostMat.uniforms.uPhantom.value = this.phantom
      this.ghostMat.uniforms.uGhostOpacity.value = this.phantom * 0.24 * (0.6 + 0.4 * this.phantomPulse)
      const wob = this.phantom * 0.05
      this.ghost.position.set(
        Math.sin(elapsed * 0.7) * wob,
        Math.cos(elapsed * 0.53) * wob,
        Math.sin(elapsed * 0.31) * wob
      )
      this.ghost.scale.setScalar(1 + Math.sin(elapsed * 0.9) * 0.006 * this.phantom)
    } else {
      this.ghost.visible = false
    }

    // 光晕随幻象强度呼吸（幻象越强越不"实在"）
    this.halo.material.opacity = (0.55 + 0.35 * this.phantomPulse) * (0.45 + 0.55 * this.phantom)
    this.raysMat.uniforms.uTime.value = elapsed
    this.raysMat.uniforms.uActivity.value = this.activity
    this.raysMat.uniforms.uIntensity.value = (0.55 + 0.55 * this.phantomPulse) * (0.55 + 0.45 * this.phantom)
    if (this.camera) this.rays.quaternion.copy(this.camera.quaternion)
    this.light.intensity = 2.3 * (0.35 + 0.65 * this.phantomPulse)

    for (let i = this.loops.length - 1; i >= 0; i--) {
      const m = this.loops[i]
      const u = m.material.uniforms
      const d = m.userData
      d.age += dt
      if (d.state === 'grow') {
        u.uProgress.value = Math.min(1.15, u.uProgress.value + dt * 0.45)
        u.uOpacity.value = Math.min(1, u.uOpacity.value + dt * 1.2)
        if (u.uProgress.value >= 1.05) { d.state = 'hold'; d.holdAt = d.age }
      } else if (d.state === 'hold') {
        u.uOpacity.value = Math.max(0, 1 - Math.max(0, d.age - d.holdAt - d.life * 0.4) / (d.life * 0.5))
        if (d.age > d.life) d.state = 'fade'
      } else {
        u.uOpacity.value -= dt * 0.9
      }
      if (u.uOpacity.value <= 0.001 || d.age > d.life + 8) {
        this.loopGroup.remove(m)
        m.geometry.dispose()
        m.material.dispose()
        this.loops.splice(i, 1)
      }
    }

    // 维持一定数量的日珥
    const promCount = this.loops.filter(l => l.userData.life > 20).length
    if (this.loops.length < 7) this.addProminence()
  }
}