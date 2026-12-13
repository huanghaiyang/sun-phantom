import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

/**
 * 行星材质与附属结构：自发光/法线/夜面灯光/云层/大气散射/环系统。
 * 全部使用自定义 shader，光照方向来自太阳（日心原点），因此每颗行星都有真实的晨昏线。
 * 贴图分辨率有限，近距离细节靠 GPU 端的 3D simplex 噪声补（屏幕空间导数做凹凸）。
 */

const PLANET_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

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
	#include <logdepthbuf_vertex>

  }
`

const PLANET_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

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
	#include <logdepthbuf_fragment>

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
    // ⚠ 噪声必须用「单位方向 × 频率」采样：直接拿物体坐标（1e6 量级）喂 snoise，
    // float32 只剩十几位精度，采样结果会碎成方块 —— 这就是之前满屏大块黑斑的来源。
    float camDist = length(cameraPosition - vWP) / max(length(vObj), 1.0);
    float dFade = 1.0 - smoothstep(9.0, 34.0, camDist);
    vec3 ndir = normalize(vObj);
    vec3 dp = ndir * (uDetailScale.x * 140.0);
    float det = fbm3(dp);
    float grain = det * 0.5 + 0.5;
    // 只有陆地/固体表面增强，避免海洋变成塑料噪点
    float solid = uHasSpec > 0.5 ? (1.0 - texture2D(uSpecMap, vUv).r * 0.82) : 1.0;
    base *= 1.0 + (grain - 0.5) * uDetailGain * solid * dFade;

    // 细节浮雕：用物体空间解析梯度算坡度，只改明暗不改法线
    // （直接扰动 N 会在球面三角形拼缝处放大成一条竖直折痕）
    float relief = 0.0;
    {
      vec3 p = dp;
      const float e = 0.09;
      float d0 = fbm3(p);
      float dx = fbm3(p + vec3(e, 0.0, 0.0)) - d0;
      float dy = fbm3(p + vec3(0.0, e, 0.0)) - d0;
      float dz = fbm3(p + vec3(0.0, 0.0, e)) - d0;
      vec3 gW = vec3(dx, dy, dz) / e;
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
    // 星光/散射补光，让夜面不是纯黑（海王星那种深蓝球体在背光侧
    // 只剩一个黑饼，条带全丢，玩家会以为渲染坏了）
    col += base * vec3(0.055, 0.070, 0.105);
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

const CLOUD_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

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
	#include <logdepthbuf_fragment>

    float a = texture2D(uMap, vUv).a;
    // 近看时用噪声补出絮状边缘，避免 1024 贴图放大后糊成一团
    // 同样必须用单位方向采样，否则 1e6 物体坐标会把云撕成方块
    vec3 ndir = normalize(vObj);
    vec3 cp = ndir * (uDetailScale.x * 180.0);
    float n = fbm3(cp);
    float n2 = fbm3(cp * 3.3 + 17.0);
    // 真实尺度下云层半径 1.36e6，同样的阈值会让整颗星球糊成一张白毯，
    // 阈值抬高一点让云带之间露出地表（低轨能看见大陆，而不是一面墙）
    a = smoothstep(0.30, 0.92, a * 1.0 + n * 0.26 + n2 * 0.12);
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

/**
 * 大气散射（单次散射近似，逐像素积分）：
 *
 * 老版本是 `pow(1-|N·V|, power)` 的一圈假光——颜色永远是同一个蓝，
 * 太阳落到边缘也不会变红，因为它根本没有"光程"这个概念。
 *
 * 现在做的是真事：从相机沿视线求它与大气壳的两个交点，把这段弦切成 6 段，
 * 每段按 exp(-h/H) 取密度、按行星本影判可见性，累加光学厚度。
 * 因为瑞利系数分通道（蓝光衰减最狠），
 *   · 贴着行星边缘、光程最长 → 蓝光先被吃光 → 边缘泛红（日落色）
 *   · 光程薄的地方 → 剩下的就是蓝 → 细窄的蓝色大气弧
 * 这是"真实大气形态"的来源，不是调色调出来的。
 */
const ATMO_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uColor;
  uniform vec3 uSunDir;
  uniform vec3 uCenter;
  uniform float uPlanetR;
  uniform float uAtmoR;
  uniform float uStrength;
  uniform float uDensity;
  uniform vec3 uSunColor;
  // ── 来自 C++ 大气引擎烘焙的物理系数（每颗天体一套） ──────────────────
  uniform vec3 uBetaR;      // 瑞利散射 1/km
  uniform vec3 uBetaM;      // 米氏散射 1/km（云 + 霾）
  uniform vec3 uBetaA;      // 吸收 1/km（臭氧/甲烷/…）
  uniform float uScaleH;    // 标高 km
  uniform float uTopKm;     // 大气顶高度 km（0 = 无大气数据，退回旧模型）
  uniform float uMieG;      // 米氏各向异性
  uniform vec3 uSkyRGB;     // 烘焙天空色（晴空）
  uniform vec3 uHazeRGB;    // 烘焙天空色（霾主导）
  uniform float uCloudTop;  // 云顶高度 km
  uniform float uCloudTau;  // 云光学厚度
  varying vec3 vWP;

  // Henyey-Greenstein 相函数：气态巨星的"前向散射亮边"靠它，而不是靠 power 手调
  float hgPhase (float mu, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (12.566370614 * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
  }

  void main () {
	#include <logdepthbuf_fragment>

    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWP - ro);
    vec3 oc = ro - uCenter;

    // 视线 ∩ 大气壳
    float b = dot(oc, rd);
    float c = dot(oc, oc) - uAtmoR * uAtmoR;
    float disc = b * b - c;
    if (disc < 0.0) discard;
    float sq = sqrt(disc);
    float t0 = -b - sq;
    float t1 = -b + sq;

    // 行星本体挡住的长度不算大气
    float cp = dot(oc, oc) - uPlanetR * uPlanetR;
    float dp = b * b - cp;
    if (dp > 0.0) {
      float tp = -b - sqrt(dp);
      if (tp > 0.0) t1 = min(t1, tp);
    }
    t0 = max(t0, 0.0);
    if (t1 <= t0 + 0.001) discard;

    float thick = max(uAtmoR - uPlanetR, 0.001);
    bool physical = uTopKm > 0.001;

    // 旧模型兜底（没有烘焙数据的天体）：指数壳 + 硬编码 beta
    float H = thick * 0.36;
    vec3 beta = physical ? (uBetaR + uBetaM) : vec3(0.52, 1.10, 2.55) * uDensity;
    vec3 betaAbs = physical ? uBetaA : vec3(0.0);

    const int N = 14;
    float ds = (t1 - t0) / float(N);
    vec3 od = vec3(0.0);
    vec3 odAbs = vec3(0.0);
    float vis = 0.0;
    float cloudAcc = 0.0;
    float sumDens = 0.0;

    for (int i = 0; i < N; i++) {
      vec3 p = ro + rd * (t0 + ds * (float(i) + 0.5));
      float rr = length(p - uCenter);
      float dens;
      float dsv;
      if (physical) {
        // 把可视壳厚度线性映射到真实 0..topKm 的高度区间：
        // 视觉上壳被放大了，但光程与密度用的仍是真实公里数，
        // 因此 8.5 km 的地球标高也能在放大的壳里给出正确的光学厚度。
        float x = clamp((rr - uPlanetR) / thick, 0.0, 1.0);
        float altKm = x * uTopKm;
        dens = exp(-altKm / max(uScaleH, 0.1));
        dsv = (ds / thick) * uTopKm;
        // 云层：在云顶附近加一层短寿命高散射，让行星边缘出现"云顶白边"
        float cloudBand = smoothstep(uCloudTop * 0.62, uCloudTop, altKm) *
                         (1.0 - smoothstep(uCloudTop, uCloudTop * 1.35 + 0.5, altKm));
        cloudAcc += cloudBand * dsv * (uCloudTau / max(uTopKm * 0.35, 0.5));
      } else {
        float hgt = max(rr - uPlanetR, 0.0);
        dens = exp(-hgt / H);
        dsv = ds / thick;
      }
      od += beta * dens * dsv;
      odAbs += betaAbs * dens * dsv;
      sumDens += dens * dsv;

      // 这一点是否在行星本影里
      vec3 oc2 = p - uCenter;
      float b2 = dot(oc2, uSunDir);
      float d2 = b2 * b2 - (dot(oc2, oc2) - uPlanetR * uPlanetR);
      float litP = (d2 > 0.0 && b2 < 0.0) ? 0.0 : 1.0;
      vis += dens * dsv * litP;
    }

    vec3 odTot = od + odAbs;
    vec3 trans = exp(-odTot);

    // 颜色：物理模式下由 beta 的波长结构 + 烘焙天空色共同决定
    vec3 tint = physical ? mix(uSkyRGB, uHazeRGB, clamp(cloudAcc * 0.6, 0.0, 1.0)) : uColor;
    vec3 col = (1.0 - trans) * uSunColor * uStrength * mix(vec3(1.0), tint, physical ? 0.92 : 0.0);

    // 前向散射：逆光看过去整圈更亮（真实的"日出环"）
    float mu = dot(rd, uSunDir);
    float phase;
    if (physical) {
      float g = clamp(uMieG, 0.0, 0.92);
      phase = 0.55 + 2.4 * hgPhase(-mu, g) + 0.55 * pow(max(mu, 0.0), 6.0);
    } else {
      phase = 0.62 + 0.85 * pow(max(mu, 0.0), 6.0);
    }
    float lit = clamp(vis / max(sumDens, 0.00001), 0.0, 1.0);
    col *= phase * (0.12 + 0.88 * lit);

    float a = clamp(max(col.r, max(col.g, col.b)) * 1.35, 0.0, 0.94);
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`

// 把烘焙数据打包成 uniform。physical 为空时 createAtmosphere 走旧的可调模型。
export function createAtmosphere (radius, color, {
  strength = 1.0, power = 3.0, density = 1.0, segments = 64, planetRadius = 0, physical = null
} = {}) {
  const biome = physical || {}
  const betaR = biome.betaR || [0, 0, 0]
  const betaM = biome.betaM || [0, 0, 0]
  const betaA = biome.betaA || [0, 0, 0]
  const sky = biome.skyRGB || [1, 1, 1]
  const haze = biome.hazeRGB || sky
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uSunColor: { value: new THREE.Color(0xfff0d6) },
      uCenter: { value: new THREE.Vector3() },
      uPlanetR: { value: planetRadius || radius * 0.94 },
      uAtmoR: { value: radius },
      uStrength: { value: strength },
      uDensity: { value: density },
      uBetaR: { value: new THREE.Vector3(betaR[0], betaR[1], betaR[2]) },
      uBetaM: { value: new THREE.Vector3(betaM[0], betaM[1], betaM[2]) },
      uBetaA: { value: new THREE.Vector3(betaA[0], betaA[1], betaA[2]) },
      uScaleH: { value: biome.scaleHeightKm || 8.0 },
      uTopKm: { value: biome.topKm || 0 },
      uMieG: { value: biome.mieG || 0.76 },
      uSkyRGB: { value: new THREE.Vector3(sky[0], sky[1], sky[2]) },
      uHazeRGB: { value: new THREE.Vector3(haze[0], haze[1], haze[2]) },
      uCloudTop: { value: (biome.cloud && biome.cloud.topKm) || 0 },
      uCloudTau: { value: (biome.cloud && biome.cloud.tau) || 0 }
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

const RING_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform sampler2D uMap;
  uniform vec3 uSunDir;
  uniform vec3 uPlanetCenter;
  uniform float uPlanetR;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vWP;

  float hash12 (vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float vnoise (vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1, 0)), f.x),
      mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x),
      f.y
    );
  }

  void main () {
	#include <logdepthbuf_fragment>

    float ang = vUv.y;                       // 0..1 绕行星一圈
    vec4 t = texture2D(uMap, vec2(vUv.x, 0.5));
    float a = t.a * uOpacity;
    if (a < 0.004) discard;

    vec3 N = normalize(vN);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWP);

    // 颗粒密度：细碎环缝 + 沿着方位角的稀薄条带（真实环里的"辐条"），
    // 让整片环不再是几张纯色同心圆，而是由无数颗粒叠出来的。
    // 难点是远处一个像素要盖住上千个噪声周期 —— 直接采样就是摩尔纹，
    // 所以把"一个像素在 uv.x 上跨了多少"算出来，按 LOD 把噪声淡回中值。
    // 两个频率不要乘在一起用（会出人字纹/编织纹），这里只做加权叠加。
    float ringSpan = max(uPlanetR * 1.9, 1.0);
    float uvPx = (length(cameraPosition - vWP) * 0.0013) / ringSpan;
    // 颗粒必须在"环平面上的长度"里取噪声，否则方位角那一维会被半径拉长，
    // 远看就是一片人字编织纹。这里换成 (弧长, 径向) 的近似极坐标。
    float rr = mix(1.34, 2.32, vUv.x);
    float arc = ang * 6.2831853 * rr;
    vec2 p = vec2(arc, vUv.x * 1.9) * 26.0;
    float pxP = uvPx * 50.0;
    float lodA = 1.0 - smoothstep(0.22, 0.70, pxP);
    float lodB = 1.0 - smoothstep(0.22, 0.70, pxP * 2.7);
    float lodS = 1.0 - smoothstep(0.25, 0.80, pxP * 1.1);
    float n1 = vnoise(p);
    float n2 = vnoise(p * 2.7 + 13.7);
    float n3 = vnoise(vec2(arc * 1.4, vUv.x * 3.0) * 2.2);
    float g = mix(0.5, n1, lodA) * 0.58 + mix(0.5, n2, lodB) * 0.42;
    float spoke = mix(0.95, 0.90 + 0.09 * n3, lodS);
    a *= (0.80 + g * 0.34) * spoke;

    // 行星在环上的投影：沿朝太阳方向做一次球体相交，命中就压暗
    float sh = 1.0;
    if (uPlanetR > 0.0) {
      vec3 oc = vWP - uPlanetCenter;
      float tt = -dot(oc, L);
      float d = length(cross(oc, L));
      if (tt > 0.0) sh = mix(0.06, 1.0, smoothstep(uPlanetR * 0.86, uPlanetR * 1.12, d));
    }

    // 掠射角：正对看时环偏"透"，近乎侧看时粒子叠得更密、更亮（真实环的观感）
    float face = abs(dot(N, V));
    float dens = mix(1.22, 0.86, face);

    float lit = (0.42 + 0.72 * abs(dot(N, L))) * sh * dens;
    float fwd = pow(max(dot(-V, L), 0.0), 5.0);
    vec3 col = t.rgb * (lit + fwd * 0.6 * sh) * (0.94 + g * 0.16);
    // 环的内外边缘各带一点冷/暖偏移：冰环偏蓝，尘埃环偏金
    col *= mix(vec3(0.96, 1.0, 1.06), vec3(1.06, 0.99, 0.90), smoothstep(0.10, 0.85, vUv.x));
    col *= 0.86;
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.97));
    #include <colorspace_fragment>
  }
`

// 环颗粒：几千个点把"环是一层平面"变成"环是无数碎块/冰粒"。
// 只在环附近可见（包围球让 three 自己剔除），几乎没有开销。
const RING_P_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  attribute float aSize;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vFade;
  uniform float uPixel;
  void main () {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vColor = aColor;
    float d = -mv.z;
    gl_PointSize = clamp(aSize * uPixel / max(d, 1.0), 1.0, 5.0);
    vFade = smoothstep(0.0, 40.0, d) * (1.0 - smoothstep(2400.0, 5200.0, d));
    gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

  }
`
const RING_P_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vFade;
  void main () {
	#include <logdepthbuf_fragment>

    vec2 q = gl_PointCoord - 0.5;
    float r = length(q);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.12, r) * vFade * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
    #include <colorspace_fragment>
  }
`

function ringParticles (inner, outer, count = 9000) {
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const siz = new Float32Array(count)
  const ice = new THREE.Color(0xdfeaff)
  const rock = new THREE.Color(0x9a8b7c)
  const dust = new THREE.Color(0xd8c49c)
  const c = new THREE.Color()
  const rand = () => Math.random()
  let n = 0
  let guard = 0
  while (n < count && guard < count * 8) {
    guard++
    const f = rand()
    const r = inner + (outer - inner) * f
    // 用与径向贴图一致的粗略光学厚度做拒绝采样：缝里的粒子自然就少了
    let dens = 0
    if (f < 0.06) dens = 0.08
    else if (f < 0.24) dens = 0.10 + (f - 0.06) / 0.18 * 0.34
    else if (f < 0.58) dens = 0.58 + (f - 0.24) / 0.34 * 0.39
    else if (f < 0.64) dens = 0.04
    else if (f < 0.90) dens = 0.64 - (f - 0.64) / 0.26 * 0.36
    else dens = 0.16 * (1 - (f - 0.9) / 0.1)
    if (rand() > dens) continue
    const ang = rand() * Math.PI * 2
    const jitter = (rand() - 0.5) * (outer - inner) * 0.006
    pos[n * 3] = Math.cos(ang) * r
    pos[n * 3 + 1] = Math.sin(ang) * r
    pos[n * 3 + 2] = jitter
    // 成分：主冰环偏白蓝，C/外缘偏尘埃金，A 环偏岩灰
    const icy = f > 0.24 && f < 0.58 ? 0.85 : (f > 0.64 && f < 0.9 ? 0.45 : 0.1)
    const t = rand()
    c.copy(dust).lerp(ice, icy)
    if (t > 0.72) c.lerp(rock, 0.55 * (1 - icy))
    c.multiplyScalar(0.55 + rand() * 0.38)
    col[n * 3] = c.r
    col[n * 3 + 1] = c.g
    col[n * 3 + 2] = c.b
    siz[n] = 1.9 + Math.pow(rand(), 2.2) * 6.5
    n++
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1))
  geo.setDrawRange(0, n)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), outer * 1.02)
  return geo
}

export function createRing (inner, outer, texture, { opacity = 0.85, planetRadius = 0, particles = true } = {}) {
  const geo = new THREE.RingGeometry(inner, outer, 220, 4)
  const pos = geo.attributes.position
  const uv = geo.attributes.uv
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const r = Math.hypot(v.x, v.y)
    const ang = Math.atan2(v.y, v.x) / (Math.PI * 2) + 0.5
    uv.setXY(i, (r - inner) / (outer - inner), ang)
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

  if (particles) {
    const count = Math.round(clampNum((outer - inner) * 1.2, 2200, 6000))
    const pg = ringParticles(inner, outer, count)
    const pm = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uOpacity: { value: Math.min(0.85, opacity + 0.05) },
        uPixel: { value: Math.max(90, outer * 0.5) }
      },
      vertexShader: RING_P_VERT,
      fragmentShader: RING_P_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending
    })
    const pts = new THREE.Points(pg, pm)
    pts.renderOrder = 4
    pts.frustumCulled = true
    mesh.add(pts)
    mesh.userData.particles = pts
  }
  return mesh
}

const clampNum = (v, a, b) => (v < a ? a : v > b ? b : v)

/** 行星外晕：一张"环状"径向贴图贴在球心，球把中心挡住，只剩球轮廓外的一圈柔光。
 *  这是"球体浸在气体里"的最强视觉信号——没有它，再好的明暗也像一颗贴纸。
 *  depthTest 必须开着（否则辉光会盖在行星正面）。
 *  环的内沿要和 sprite 的世界尺寸对齐：scale=1.30 时，球轮廓落在贴图半径 1/1.30=0.769 处。 */
import { limbGlowTexture } from './GlowTexture.js'

/* 行星外晕贴图：half-float 解析剖面（原来的 8-bit canvas 会在暗部拉出同心色阶）。
   内沿仍对齐球轮廓（贴图半径 0.769R），外沿在 r=1 之前收到 0。 */
let haloTexCache = null
export function haloTexture () {
  if (haloTexCache) return haloTexCache
  haloTexCache = limbGlowTexture()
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