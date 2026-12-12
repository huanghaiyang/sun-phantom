import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

/**
 * 行星材质与附属结构：自发光/法线/夜面灯光/云层/大气散射/环系统。
 * 全部使用自定义 shader，光照方向来自太阳（日心原点），因此每颗行星都有真实的晨昏线。
 * 贴图分辨率有限，近距离细节靠 GPU 端的 3D simplex 噪声补（屏幕空间导数做凹凸）。
 */

const PLANET_VERT = /* glsl */`
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;
  varying vec3 vObj;
  void main () {
    vUv = uv;
    vObj = position;
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWP = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const PLANET_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uMap;
  uniform sampler2D uNormalMap;
  uniform sampler2D uSpecMap;
  uniform sampler2D uNightMap;
  uniform sampler2D uCloudMap;
  uniform vec3 uSunDir;
  uniform vec3 uAtmoColor;
  uniform vec3 uTint;
  uniform vec3 uDetailScale;
  uniform float uHasNight;
  uniform float uHasSpec;
  uniform float uHasNormal;
  uniform float uHasClouds;
  uniform float uNightGain;
  uniform float uSpecGain;
  uniform float uBumpScale;
  uniform float uDetailBump;
  uniform float uDetailGain;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;
  varying vec3 vObj;

  ${NOISE_GLSL}

  float fbm3 (vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  void main () {
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWP);
    vec3 L = normalize(uSunDir);
    vec3 base = texture2D(uMap, vUv).rgb * uTint;

    // 法线细节（山脉、裂谷、撞击坑）
    if (uHasNormal > 0.5) {
      vec3 nrm = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
      vec3 up = abs(N.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
      vec3 T = normalize(cross(up, N));
      vec3 B = cross(N, T);
      N = normalize(nrm.x * uBumpScale * T + nrm.y * uBumpScale * B + nrm.z * N);
    }

    float ndl = dot(N, L);
    float diff = clamp(ndl, 0.0, 1.0);
    float day = smoothstep(-0.16, 0.40, ndl);

    // 云影
    if (uHasClouds > 0.5) {
      vec3 upv = abs(N.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
      vec3 T = normalize(cross(upv, N));
      vec3 B = cross(N, T);
      vec2 off = vec2(dot(L, T), dot(L, B)) * 0.008;
      float cs = texture2D(uCloudMap, vUv + off).a;
      base *= 1.0 - cs * 0.40 * day;
    }

    // GPU 端表面细节：贴图糊了以后靠它撑住近距离锐度
    float camDist = length(cameraPosition - vWP) / max(length(vObj), 1.0);
    float dFade = 1.0 - smoothstep(9.0, 34.0, camDist);
    float det = fbm3(vObj * uDetailScale);
    float grain = det * 0.5 + 0.5;
    // 只有陆地/固体表面增强，避免海洋变成塑料噪点
    float solid = uHasSpec > 0.5 ? (1.0 - texture2D(uSpecMap, vUv).r * 0.82) : 1.0;
    base *= 1.0 + (grain - 0.5) * uDetailGain * solid * dFade;

    // 细节浮雕：用物体空间解析梯度算坡度，只改明暗不改法线
    // （直接扰动 N 会在球面三角形拼缝处放大成一条竖直折痕）
    float relief = 0.0;
    {
      vec3 p = vObj * uDetailScale;
      const float e = 0.09;
      float d0 = fbm3(p);
      float dx = fbm3(p + vec3(e, 0.0, 0.0)) - d0;
      float dy = fbm3(p + vec3(0.0, e, 0.0)) - d0;
      float dz = fbm3(p + vec3(0.0, 0.0, e)) - d0;
      vec3 gW = vec3(dx, dy, dz) / e * uDetailScale;
      float slope = dot(gW - N * dot(gW, N), L);
      relief = slope * uDetailBump * solid * dFade * 14.0;
      relief = relief / (1.0 + abs(relief)) * 0.9;   // 软饱和，避免硬边斑块
    }

    ndl = dot(N, L);
    // wrap diffuse：晨昏线有厚度，球体不是一刀切成明暗两半
    diff = clamp((ndl + 0.16) / 1.16, 0.0, 1.0);
    day = smoothstep(-0.12, 0.32, ndl);
    float mu = max(dot(N, V), 0.0);

    vec3 col = base * (0.030 + 1.12 * pow(diff, 1.20));
    col *= 1.0 + relief * 0.55;
    // 星光/散射补光，让夜面不是纯黑
    col += base * vec3(0.012, 0.018, 0.034);
    // 明暗交界带：大气把光侧向散射过来，形成一条暖带（半球感的关键）
    float term = smoothstep(0.60, 0.10, diff) * smoothstep(0.02, 0.32, diff);
    col += base * uAtmoColor * term * 0.50 * (0.35 + 0.65 * mu);

    // 海洋镜面反光
    if (uHasSpec > 0.5) {
      float sp = texture2D(uSpecMap, vUv).r;
      vec3 H = normalize(L + V);
      float s = pow(max(dot(N, H), 0.0), 42.0) * sp * uSpecGain;
      col += vec3(0.86, 0.93, 1.0) * s;
    }

    // 夜面城市灯光
    if (uHasNight > 0.5) {
      vec3 n = texture2D(uNightMap, vUv).rgb;
      col += n * (1.0 - day) * uNightGain;
    }

    // 大气边缘（球内视角的柱状散射）：逆光侧更亮，正对镜头薄
    float fres = pow(1.0 - mu, 2.8);
    float back = smoothstep(0.40, -0.50, ndl);
    col += uAtmoColor * fres * (0.16 + 0.72 * day) * (0.65 + 1.20 * back);
    // 视向边缘压暗：球面法线转到侧向时自然变暗，强化厚度感
    col *= 0.72 + 0.28 * pow(mu, 0.30);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

export function createPlanetMaterial ({
  map, normalMap = null, specMap = null, nightMap = null, cloudMap = null,
  res = [1024, 512], tint = 0xffffff, atmoColor = 0x2b5c8a,
  nightGain = 1.4, specGain = 0.9, bumpScale = 1.0,
  detailScale = [0.09, 0.09, 0.09], detailGain = 0.35, detailBump = 1.0
}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uNormalMap: { value: normalMap },
      uSpecMap: { value: specMap },
      uNightMap: { value: nightMap },
      uCloudMap: { value: cloudMap },
      uRes: { value: new THREE.Vector2(res[0], res[1]) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uAtmoColor: { value: new THREE.Color(atmoColor) },
      uTint: { value: new THREE.Color(tint) },
      uDetailScale: { value: new THREE.Vector3().fromArray(detailScale) },
      uHasNight: { value: nightMap ? 1 : 0 },
      uHasSpec: { value: specMap ? 1 : 0 },
      uHasNormal: { value: normalMap ? 1 : 0 },
      uHasClouds: { value: cloudMap ? 1 : 0 },
      uNightGain: { value: nightGain },
      uSpecGain: { value: specGain },
      uBumpScale: { value: bumpScale },
      uDetailGain: { value: detailGain },
      uDetailBump: { value: detailBump }
    },
    vertexShader: PLANET_VERT,
    fragmentShader: PLANET_FRAG
  })
}

const CLOUD_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uMap;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  uniform vec3 uDetailScale;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;
  varying vec3 vObj;

  ${NOISE_GLSL}

  float fbm3 (vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  void main () {
    float a = texture2D(uMap, vUv).a;
    // 近看时用噪声补出絮状边缘，避免 1024 贴图放大后糊成一团
    float n = fbm3(vObj * uDetailScale);
    float n2 = fbm3(vObj * uDetailScale * 3.3 + 17.0);
    a = smoothstep(0.16, 0.84, a * 1.0 + n * 0.34 + n2 * 0.16);
    if (a < 0.006) discard;
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWP);
    vec3 L = normalize(uSunDir);
    float diff = clamp(dot(N, L), 0.0, 1.0);
    float lit = 0.10 + 1.0 * pow(diff, 0.85);
    float edge = pow(clamp(dot(N, V), 0.0, 1.0), 0.45);
    vec3 col = vec3(1.0, 0.985, 0.96) * lit;
    col += vec3(0.30, 0.46, 0.72) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0) * 0.30;
    gl_FragColor = vec4(col, a * uOpacity * edge);
    #include <colorspace_fragment>
  }
`

export function createCloudLayer (radius, texture, { opacity = 0.9, segments = 128, detailScale = 0.5 } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: opacity },
      uDetailScale: { value: new THREE.Vector3(detailScale, detailScale, detailScale) }
    },
    vertexShader: PLANET_VERT,
    fragmentShader: CLOUD_FRAG,
    transparent: true,
    depthWrite: false
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments / 2), mat)
  mesh.renderOrder = 1
  return mesh
}

const ATMO_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColor;
  uniform vec3 uSunDir;
  uniform float uStrength;
  uniform float uPower;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;

  void main () {
    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWP);
    float rim = pow(1.0 - abs(dot(N, V)), uPower);
    vec3 L = normalize(uSunDir);
    float ndl = dot(N, L);
    float lit = smoothstep(-0.55, 0.45, ndl);
    // 逆光侧的那圈亮边：现实里大气前向散射，行星背光时边缘最亮
    float back = smoothstep(0.35, -0.55, ndl);
    float a = rim * uStrength * (0.10 + 0.90 * lit);
    vec3 c = uColor * (0.42 + 1.10 * lit) + vec3(0.20, 0.28, 0.40) * back * rim * 0.9;
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }
`

export function createAtmosphere (radius, color, { strength = 1.0, power = 3.0, segments = 64 } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uStrength: { value: strength },
      uPower: { value: power }
    },
    vertexShader: PLANET_VERT,
    fragmentShader: ATMO_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.BackSide
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments / 2), mat)
  mesh.renderOrder = 2
  return mesh
}

const RING_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uMap;
  uniform vec3 uSunDir;
  uniform vec3 uPlanetCenter;
  uniform float uPlanetR;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;

  void main () {
    vec4 t = texture2D(uMap, vec2(vUv.x, 0.5));
    float a = t.a * uOpacity;
    if (a < 0.004) discard;
    vec3 N = normalize(vN);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWP);

    // 行星在环上的投影：沿朝太阳方向做一次球体相交，命中就压暗
    float sh = 1.0;
    if (uPlanetR > 0.0) {
      vec3 oc = vWP - uPlanetCenter;
      float tt = -dot(oc, L);
      float d = length(cross(oc, L));
      if (tt > 0.0) sh = mix(0.07, 1.0, smoothstep(uPlanetR * 0.86, uPlanetR * 1.10, d));
    }

    float lit = (0.30 + 0.80 * abs(dot(N, L))) * sh;
    // 环粒子的前向散射：逆光看过去，环会亮成一条细带
    float fwd = pow(max(dot(-V, L), 0.0), 5.0);
    vec3 col = t.rgb * (lit + fwd * 0.55 * sh);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

export function createRing (inner, outer, texture, { opacity = 0.85, planetRadius = 0 } = {}) {
  const geo = new THREE.RingGeometry(inner, outer, 220, 4)
  const pos = geo.attributes.position
  const uv = geo.attributes.uv
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const r = Math.hypot(v.x, v.y)
    uv.setXY(i, (r - inner) / (outer - inner), 0.5)
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uPlanetCenter: { value: new THREE.Vector3() },
      uPlanetR: { value: planetRadius },
      uOpacity: { value: opacity }
    },
    vertexShader: PLANET_VERT,
    fragmentShader: RING_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.rotation.x = -Math.PI / 2
  mesh.renderOrder = 3
  return mesh
}

/** 行星外晕：一张"环状"径向贴图贴在球心，球把中心挡住，只剩球轮廓外的一圈柔光。
 *  这是"球体浸在气体里"的最强视觉信号——没有它，再好的明暗也像一颗贴纸。
 *  depthTest 必须开着（否则辉光会盖在行星正面）。
 *  环的内沿要和 sprite 的世界尺寸对齐：scale=1.30 时，球轮廓落在贴图半径 1/1.30=0.769 处。 */
let haloTexCache = null
export function haloTexture () {
  if (haloTexCache) return haloTexCache
  const s = 256
  const c = document.createElement('canvas')
  c.width = s
  c.height = s
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(s, s)
  const edge = 0.769
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = ((x + 0.5) / s) * 2 - 1
      const dy = ((y + 0.5) / s) * 2 - 1
      const r = Math.hypot(dx, dy)
      const inner = smooth(edge - 0.006, edge + 0.012, r)
      // 外沿必须在贴图边界（r=1）之前收到 0，否则整个四边形都会亮着——会出现一块方形光斑
      const outer = 1 - smooth(edge + 0.02, edge + 0.17, r)
      const a = Math.pow(inner * outer, 1.15) * 0.78
      const i = (y * s + x) * 4
      img.data[i] = 255
      img.data[i + 1] = 255
      img.data[i + 2] = 255
      img.data[i + 3] = Math.max(0, Math.min(255, a * 255))
    }
  }
  ctx.putImageData(img, 0, 0)
  haloTexCache = new THREE.CanvasTexture(c)
  haloTexCache.colorSpace = THREE.SRGBColorSpace
  return haloTexCache
}

export function createHalo (radius, color, { strength = 0.55, scale = 1.30 } = {}) {
  const mat = new THREE.SpriteMaterial({
    map: haloTexture(),
    color,
    transparent: true,
    opacity: strength,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true
  })
  const sp = new THREE.Sprite(mat)
  sp.scale.setScalar(radius * 2 * scale)
  sp.renderOrder = 1
  sp.userData.strength = strength
  return sp
}

/** 卫星/空间站之类的小目标：机体 + 太阳能板 + 闪灯 */
let glowTexCache = null
function glowTexture () {
  if (glowTexCache) return glowTexCache
  const s = 128
  const c = document.createElement('canvas')
  c.width = s
  c.height = s
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.25, 'rgba(255,220,190,0.55)')
  g.addColorStop(0.6, 'rgba(255,150,90,0.12)')
  g.addColorStop(1, 'rgba(255,120,60,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, s, s)
  glowTexCache = new THREE.CanvasTexture(c)
  glowTexCache.colorSpace = THREE.SRGBColorSpace
  return glowTexCache
}

export function createSatellite (scale = 1, color = 0x9fb4c8) {
  const g = new THREE.Group()
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(3.2 * scale, 2.2 * scale, 2.6 * scale),
    new THREE.MeshStandardMaterial({ color, metalness: 0.65, roughness: 0.45, emissive: 0x101820, emissiveIntensity: 0.4 })
  )
  g.add(body)

  const panelMat = new THREE.MeshStandardMaterial({
    color: 0x1b3f6b, metalness: 0.5, roughness: 0.35, emissive: 0x0a1c33, emissiveIntensity: 0.7
  })
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5 * scale, 0.5 * scale, 0.5 * scale), panelMat)
    arm.position.set(s * 2.0 * scale, 0, 0)
    g.add(arm)
    const panel = new THREE.Mesh(new THREE.BoxGeometry(4.6 * scale, 0.22 * scale, 2.2 * scale), panelMat)
    panel.position.set(s * 4.6 * scale, 0, 0)
    g.add(panel)
  }

  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: 0xff7a4a,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  }))
  beacon.scale.setScalar(6 * scale)
  beacon.position.y = 1.6 * scale
  g.add(beacon)
  g.userData.beacon = beacon
  return g
}