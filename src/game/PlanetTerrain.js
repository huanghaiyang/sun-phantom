import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

/**
 * 行星地表层 —— 让"一颗贴着贴图的球"变成"一片能掠过的地"。
 *
 * 思路（无人深空那套的逻辑，用最少的几何量做出来）：
 *   1. 球面只负责"远看是一个天体"，真正的地面是一块跟着飞船走的**局部地形补丁**：
 *      极坐标不适用（外圈被拉成锯齿），所以用「二次方扭曲的方格」——
 *      中心密到 0.1 单位、外缘疏到 9 单位，铺满视界即可。
 *   2. 高度场是 4 阶 simplex 分形，定义域是**行星局部坐标**（补丁是 tilt 的子节点，
 *      所以星球自转时地面不会从脚下滑走）。
 *   3. 曲率 y -= r²/2R：地平线是真的地平线，远处的地面自己弯下去挡住，不需要雾硬切。
 *   4. 海洋不是另一个水面，而是把 y = max(h, 海平面) 夹住，h 小于海平面的地方就着色成水，
 *      于是海岸线永远严丝合缝（两张网格求交会露出锯齿）。
 *   5. 植被/岩石是实例化的，位置在行星局部坐标里做斐波那契球分布 —— 再也不需要"跟着飞船重新撒树"，
 *      距离淡出在顶点着色器里算。
 *   6. 再叠一层天空穹顶（跟着相机的 BackSide 球）：进大气层后星空让位给大气渐变 + 太阳圆盘，
 *      太阳压到地平线时地平线一侧自动染红。
 *
 * CPU 侧有一份逐行一致的噪声移植（jsNoise.js），碰撞用得到。
 */

/** 与 jsNoise.js 的 terrainNoise() 必须逐行一致 */
const TERRAIN_GLSL = /* glsl */`
  float tFbm (vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }
  float terrainH (vec3 pp, float R) {
    float k1 = 2.4 / R;
    float k2 = 8.0 / R;
    float k3 = 19.0 / R;
    float a = tFbm(pp * k1 + 11.0);
    float b = tFbm(pp * k2 - 4.0);
    float c = 1.0 - abs(tFbm(pp * k3 + 2.0));
    return a * 0.62 + b * 0.30 + (c * c - 0.45) * 0.30;
  }
`

const PATCH_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  precision highp float;
  uniform mat4 uPatchMat;
  uniform float uExtent;
  uniform float uR;
  uniform float uAmp;
  uniform float uSea;
  varying vec3 vWP;
  varying vec3 vPP;
  varying float vH;
  varying vec3 vN;
  varying vec3 vUp;

  ${NOISE_GLSL}
  ${TERRAIN_GLSL}

  void main () {
    vec2 q = position.xz;                  // -0.5 .. 0.5
    vec2 w = sign(q) * q * q * 4.0;         // 二次方扭曲：中心密、边缘疏
    vec3 lp = vec3(w.x * uExtent, 0.0, w.y * uExtent);

    vec3 pp = (uPatchMat * vec4(lp, 1.0)).xyz;
    float h = terrainH(pp, uR);

    // 坡度法线：两次额外采样（地形是平滑的，差分会给出连续法线，不是刻面）
    float e = max(0.8, uExtent * 0.004);
    float hx = terrainH((uPatchMat * vec4(lp + vec3(e, 0.0, 0.0), 1.0)).xyz, uR);
    float hz = terrainH((uPatchMat * vec4(lp + vec3(0.0, 0.0, e), 1.0)).xyz, uR);
    // 曲率也参与斜率，否则远处的地面是平的
    float dhx = (hx - h) * uAmp / e - lp.x / uR;
    float dhz = (hz - h) * uAmp / e - lp.z / uR;
    vec3 nLocal = normalize(vec3(-dhx, 1.0, -dhz));

    float curv = -dot(lp.xz, lp.xz) / (2.0 * uR);
    float y = max(h, uSea) * uAmp + curv;
    lp.y = y;

    vec4 wp = modelMatrix * vec4(lp, 1.0);
    vWP = wp.xyz;
    vPP = pp;
    vH = h;
    vUp = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
    vN = normalize(mat3(modelMatrix) * nLocal);
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const PATCH_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uWater;
  uniform vec3 uShallow;
  uniform vec3 uSand;
  uniform vec3 uGrass;
  uniform vec3 uForest;
  uniform vec3 uRock;
  uniform vec3 uSnow;
  uniform vec3 uHazeColor;
  uniform float uHaze;
  uniform float uFogK;
  uniform float uLife;
  uniform float uSnowLine;
  uniform float uSea;
  uniform float uAmp;
  uniform float uR;
  uniform float uTime;
  varying vec3 vWP;
  varying vec3 vPP;
  varying float vH;
  varying vec3 vN;
  varying vec3 vUp;

  ${NOISE_GLSL}

  void main () {
	#include <logdepthbuf_fragment>

    vec3 N = normalize(vN);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWP);
    float ndl = dot(N, L);
    float lat = abs(vPP.y) / uR;
    vec3 alb;
    float water = 0.0;

    if (vH < uSea) {
      // 海面：按水深分色，浅滩发青、深海发蓝黑；法线用细波纹扰动
      water = 1.0;
      float depth = clamp((uSea - vH) * 3.4, 0.0, 1.0);
      alb = mix(uShallow, uWater, pow(depth, 0.65));
      vec3 wn = normalize(vec3(
        snoise(vPP * (7.0 / uR) + vec3(uTime * 0.06, 0.0, 0.0)) * 0.10,
        1.0,
        snoise(vPP * (7.0 / uR) - vec3(0.0, 0.0, uTime * 0.06)) * 0.10
      ));
      N = normalize(mix(N, wn, 0.55));
      ndl = dot(N, L);
    } else {
      // 细节法线：顶点间距是几个单位，给不出碎石和草丛的起伏。
      // 用两阶噪声在片元里扰动法线，近看才不是一块塑料板
      float b1 = snoise(vPP * (54.0 / uR) + 7.0);
      float b2 = snoise(vPP * (170.0 / uR) - 3.0);
      N = normalize(N + vec3(b1, 0.0, b2) * 0.17);
      ndl = dot(N, L);
      float slope = 1.0 - clamp(N.y, 0.0, 1.0);
      // 生物群系不再只看高度（否则整块大陆都是沙滩色）：
      // 先用一个大陆尺度的干湿噪声分出草原 / 雨林 / 荒漠，再叠海岸、陡坡、雪线、极冠
      float wet = snoise(vPP * (2.2 / uR) + 17.0) * 0.5 + 0.5;
      float wet2 = snoise(vPP * (5.7 / uR) - 29.0) * 0.5 + 0.5;
      vec3 land = mix(uGrass, uForest, smoothstep(0.34, 0.72, wet * 0.75 + wet2 * 0.25) * uLife);
      // 荒漠斑块
      land = mix(uSand, land, smoothstep(0.16, 0.42, wet));
      // 海岸沙带
      land = mix(land, uSand, smoothstep(uSea + 0.045, uSea + 0.004, vH) * 0.92);
      // 陡坡裸岩
      land = mix(land, uRock, smoothstep(0.40, 0.74, slope) * 0.9);
      // 雪线 + 极冠
      land = mix(land, uSnow, smoothstep(uSnowLine, uSnowLine + 0.18, vH + lat * 0.55));
      land = mix(land, uSnow, smoothstep(0.78, 0.94, lat));
      alb = land;

      // 三个尺度的斑驳：把"一整块纯色"打碎成草地 / 灌丛 / 裸土，
      // 没有这一层，地形永远像塑料板
      float m1 = snoise(vPP * (11.0 / uR) + 3.0);
      float m2 = snoise(vPP * (41.0 / uR) - 11.0);
      float m3 = snoise(vPP * (118.0 / uR) + 23.0);
      alb *= 0.82 + m1 * 0.11 + m2 * 0.10 + m3 * 0.06;
      alb = mix(alb, uForest, clamp(m1 * 0.5 + 0.5, 0.0, 1.0) * 0.24 * uLife);
      alb = mix(alb, uRock, clamp(m2 * 0.5 + 0.5, 0.0, 1.0) * 0.20);
    }

    float sun = clamp((ndl + 0.04) / 1.04, 0.0, 1.0);
    float term = smoothstep(-0.07, 0.20, ndl);              // 明暗交界
    vec3 col = alb * (0.05 + 1.02 * pow(sun, 1.05));
    // 天光：只有阴影侧才明显，向阳面几乎不加（不然整片地面糊成奶白）
    col += alb * uHazeColor * 0.34 * (0.45 + 0.55 * clamp(N.y, 0.0, 1.0)) * (1.0 - term);

    if (water > 0.5) {
      vec3 H = normalize(L + V);
      float spec = pow(max(dot(N, H), 0.0), 300.0) * 2.6;
      float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
      col += uSunColor * spec * term;
      col += uHazeColor * fres * 0.55 * term;
    }
    col *= uSunColor;

    float d = length(cameraPosition - vWP);
    float fog = 1.0 - exp(-pow(d * uFogK, 1.6));
    col = mix(col, uHazeColor, clamp(fog * 0.46 + uHaze * 0.40, 0.0, 0.80));

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

const SPRITE_VERT_HEAD = /* glsl */`
  precision highp float;
  attribute vec3 aDir;
  attribute vec3 aRand;
  uniform float uR;
  uniform float uAmp;
  uniform float uSea;
  uniform float uFar;
  uniform float uLife;
  varying vec2 vUv;
  varying float vLit;
  varying float vTone;

  ${NOISE_GLSL}
  ${TERRAIN_GLSL}
`

const TREE_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  ${SPRITE_VERT_HEAD}
  uniform vec3 uSunDir;
  void main () {
    vUv = uv;
    vec3 up = normalize(aDir);
    float h = terrainH(up * uR, uR);
    if (h < uSea + 0.012 || uLife < 0.02) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);   // 推到裁剪空间外
      return;
    }
    vec3 t1 = normalize(cross(up, abs(up.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
    vec3 t2 = cross(up, t1);
    float ang = aRand.y * 6.2831853;
    vec3 right = t1 * cos(ang) + t2 * sin(ang);
    vec3 fwd = cross(up, right);

    float s = aRand.x;
    vec3 base = up * (uR + h * uAmp);
    vec3 np = base + right * position.x * s + up * position.y * s + fwd * position.z * s;

    vec4 wp = modelMatrix * vec4(np, 1.0);
    float d = length(wp.xyz - cameraPosition);
    float vis = (1.0 - smoothstep(uFar * 0.55, uFar, d)) * smoothstep(30.0, 110.0, d);
    if (vis < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    float lit = 0.22 + 0.95 * clamp(dot(up, normalize(uSunDir)), 0.0, 1.0);
    vLit = lit;
    vTone = aRand.z;
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const TREE_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform sampler2D uMap;
  uniform vec3 uLeaf;
  uniform vec3 uLeaf2;
  varying vec2 vUv;
  varying float vLit;
  varying float vTone;
  void main () {
	#include <logdepthbuf_fragment>

    vec4 t = texture2D(uMap, vUv);
    if (t.a < 0.42) discard;
    vec3 c = mix(uLeaf, uLeaf2, vTone);
    c *= vLit * (0.82 + 0.30 * t.r);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`

const ROCK_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  ${SPRITE_VERT_HEAD}
  uniform vec3 uSunDir;
  varying vec3 vN;
  void main () {
    vUv = uv;
    vec3 up = normalize(aDir);
    float h = terrainH(up * uR, uR);
    if (h < uSea + 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 t1 = normalize(cross(up, abs(up.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
    vec3 t2 = cross(up, t1);
    float ang = aRand.y * 6.2831853;
    vec3 right = t1 * cos(ang) + t2 * sin(ang);
    vec3 fwd = cross(up, right);

    float s = aRand.x;
    vec3 base = up * (uR + h * uAmp);
    vec3 np = base + right * position.x * s + up * position.y * s + fwd * position.z * s;

    vec4 wp = modelMatrix * vec4(np, 1.0);
    float d = length(wp.xyz - cameraPosition);
    float vis = (1.0 - smoothstep(uFar * 0.5, uFar, d)) * smoothstep(3.0, 20.0, d);
    if (vis < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    vN = normalize(mat3(modelMatrix) * (right * normal.x + up * normal.y + fwd * normal.z));
    vLit = 0.16 + 0.95 * clamp(dot(vN, normalize(uSunDir)), 0.0, 1.0);
    vTone = aRand.z;
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const ROCK_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uRock;
  varying vec2 vUv;
  varying float vLit;
  varying float vTone;
  void main () {
	#include <logdepthbuf_fragment>

    vec3 c = uRock * (0.72 + vTone * 0.55) * vLit;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`

const SKY_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec3 vDir;
  void main () {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	#include <logdepthbuf_vertex>

  }
`

const SKY_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uDensity;
  uniform float uSunHeight;
  varying vec3 vDir;
  void main () {
	#include <logdepthbuf_fragment>

    vec3 d = normalize(vDir);
    float t = pow(clamp(d.y, 0.0, 1.0), 0.62);
    vec3 c = mix(uHorizon, uZenith, t);
    c = mix(c, uHorizon * 0.42, smoothstep(0.0, -0.30, d.y));

    // 太阳：大范围前向散射 + 一个硬圆盘
    float sd = max(dot(d, uSunDir), 0.0);
    c += uSunColor * pow(sd, 5.0) * 0.30 * uDensity;
    c += uSunColor * pow(sd, 1400.0) * 3.0;

    // 太阳压低时，地平线一圈染红（真实大气的关键特征）
    float low = 1.0 - clamp(uSunHeight * 2.6 + 0.25, 0.0, 1.0);
    c = mix(c, uHorizon * vec3(1.25, 0.60, 0.34), low * (1.0 - t) * 0.9);

    gl_FragColor = vec4(c, min(1.0, pow(uDensity, 0.5) * 1.28));
    #include <colorspace_fragment>
  }
`

// ── 植被贴图：一棵针叶树的剪影，顶点色由实例随机 ────────────────────────
let treeTexCache = null
function treeTexture () {
  if (treeTexCache) return treeTexCache
  const w = 64
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  ctx.clearRect(0, 0, w, h)
  // 树干
  ctx.fillStyle = 'rgba(120,110,100,1)'
  ctx.fillRect(w / 2 - 3, h * 0.62, 6, h * 0.38)
  // 三层针叶，边缘带随机缺口
  const layers = [[0.30, 0.62], [0.52, 0.80], [0.72, 1.0]]
  for (let i = 0; i < layers.length; i++) {
    const [y0, y1] = layers[i]
    const top = h * (1 - y1)
    const bot = h * (1 - y0)
    const half = (w * 0.5) * (0.42 + i * 0.24)
    ctx.beginPath()
    ctx.moveTo(w / 2, top)
    const n = 5
    for (let k = 0; k <= n; k++) {
      const t = k / n
      ctx.lineTo(w / 2 + half * t, top + (bot - top) * t)
    }
    for (let k = n; k >= 0; k--) {
      const t = k / n
      ctx.lineTo(w / 2 - half * t, top + (bot - top) * t)
    }
    ctx.closePath()
    const g = 40 + i * 14
    ctx.fillStyle = `rgba(${g},${120 + i * 20},${g - 10},1)`
    ctx.fill()
  }
  treeTexCache = new THREE.CanvasTexture(c)
  treeTexCache.colorSpace = THREE.SRGBColorSpace
  treeTexCache.anisotropy = 4
  return treeTexCache
}

function crossBillboardGeometry () {
  const g = new THREE.BufferGeometry()
  const pos = [
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5
  ]
  const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.translate(0, 0.5, 0) // 底部落在原点，改由 shader 平移到地面
  return g
}

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _q1 = new THREE.Quaternion()
const _m1 = new THREE.Matrix4()
const _Y = new THREE.Vector3(0, 1, 0)

export class PlanetTerrain {
  constructor (scene) {
    this.scene = scene
    this.active = null
    this.tier = 0
    this.alt = 0

    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(0x2a5f9e) },
        uHorizon: { value: new THREE.Color(0xa8c6e0) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(0xffe7c4) },
        uDensity: { value: 0 },
        uSunHeight: { value: 1 }
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      // 深度测试必须开着：透明通道在所有不透明物体之后画，
      // 如果关掉，这层穹顶就会整片糊在地形前面，地表永远像隔着一层蓝玻璃
      depthTest: true
    })
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(46000, 32, 20), this.skyMat)
    this.sky.renderOrder = 50
    this.sky.frustumCulled = false
    this.sky.visible = false
    scene.add(this.sky)
  }

  /** 给一颗行星建地形层（懒加载：只有真的贴近了才花这份显存） */
  ensure (body) {
    if (body._terrain) return body._terrain
    const cfg = body.terrainCfg
    if (!cfg) return null
    const R = body.radius

    // ── 地面补丁 ──────────────────────────────────────────────────────
    const geo = new THREE.PlaneGeometry(1, 1, cfg.seg, cfg.seg)
    geo.rotateX(-Math.PI / 2)
    const patchMat = new THREE.ShaderMaterial({
      uniforms: {
        uPatchMat: { value: new THREE.Matrix4() },
        uExtent: { value: R * cfg.extent },
        uR: { value: R },
        uAmp: { value: R * cfg.amp },
        uSea: { value: cfg.sea },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uSunColor: { value: new THREE.Color(0xfff2dd) },
        uWater: { value: new THREE.Color(cfg.water) },
        uShallow: { value: new THREE.Color(cfg.shallow) },
        uSand: { value: new THREE.Color(cfg.sand) },
        uGrass: { value: new THREE.Color(cfg.grass) },
        uForest: { value: new THREE.Color(cfg.forest) },
        uRock: { value: new THREE.Color(cfg.rock) },
        uSnow: { value: new THREE.Color(cfg.snow) },
        uHazeColor: { value: new THREE.Color(0x9fc4e8) },
        uHaze: { value: 0 },
        uFogK: { value: 0.0035 },
        uLife: { value: cfg.life },
        uSnowLine: { value: cfg.snowLine },
        uTime: { value: 0 }
      },
      vertexShader: PATCH_VERT,
      fragmentShader: PATCH_FRAG
    })
    const patch = new THREE.Mesh(geo, patchMat)
    patch.frustumCulled = false
    patch.renderOrder = 0
    patch.visible = false
    body.tilt.add(patch)

    // ── 树 ────────────────────────────────────────────────────────────
    const trees = this.makeScatter(body, cfg, 'tree')
    const rocks = this.makeScatter(body, cfg, 'rock')

    body._terrain = { patch, trees, rocks, cfg }
    return body._terrain
  }

  makeScatter (body, cfg, kind) {
    const isTree = kind === 'tree'
    // 没有生命的行星不建树的实例（顶点着色器里判 uLife 还得跑一遍 12 次噪声，纯浪费）
    const count = isTree ? (cfg.life > 0.05 ? cfg.trees : 0) : cfg.rocks
    if (!count) return null
    const R = body.radius
    const geo = isTree ? crossBillboardGeometry() : new THREE.IcosahedronGeometry(1, 0)
    if (!isTree) geo.scale(1, 0.75, 1)

    const dirs = new Float32Array(count * 3)
    const rands = new Float32Array(count * 3)
    const ga = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < count; i++) {
      // 斐波那契球：均匀铺满整颗行星，不需要"跟着飞船重新撒"
      const y = 1 - (i + 0.5) * 2 / count
      const r = Math.sqrt(Math.max(0, 1 - y * y))
      const th = ga * i
      dirs[i * 3] = Math.cos(th) * r
      dirs[i * 3 + 1] = y
      dirs[i * 3 + 2] = Math.sin(th) * r
      // 尺寸用 R 的比例：地球 300 → 树高 7 左右
      rands[i * 3] = isTree
        ? R * (0.007 + Math.random() * 0.006)
        : R * (0.002 + Math.random() * 0.007)
      rands[i * 3 + 1] = Math.random()
      rands[i * 3 + 2] = Math.random()
    }
    geo.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3))
    geo.setAttribute('aRand', new THREE.BufferAttribute(rands, 3))

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uR: { value: R },
        uAmp: { value: R * cfg.amp },
        uSea: { value: cfg.sea },
        uFar: { value: R * 1.2 },
        uLife: { value: cfg.life },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uMap: { value: treeTexture() },
        uLeaf: { value: new THREE.Color(cfg.leaf) },
        uLeaf2: { value: new THREE.Color(cfg.leaf2) },
        uRock: { value: new THREE.Color(cfg.rock) }
      },
      vertexShader: isTree ? TREE_VERT : ROCK_VERT,
      fragmentShader: isTree ? TREE_FRAG : ROCK_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      alphaTest: 0.42
    })
    const mesh = new THREE.InstancedMesh(geo, mat, count)
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage)
    // 矩阵不用：位置全在顶点着色器里按 aDir 算。给每个实例一个单位矩阵即可。
    const id = new THREE.Matrix4()
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, id)
    mesh.instanceMatrix.needsUpdate = true
    mesh.frustumCulled = false
    mesh.visible = false
    mesh.renderOrder = 1
    body.tilt.add(mesh)
    return mesh
  }

  hide (body) {
    if (!body || !body._terrain) return
    const t = body._terrain
    t.patch.visible = false
    if (t.trees) t.trees.visible = false
    if (t.rocks) t.rocks.visible = false
    this.takeOver(body, false)
  }

  /**
   * 地表接管：地形补丁和行星本体的球壳是同一层半径，谁先画谁赢 ——
   * 结果就是球面（还有云壳）把地形整片盖住，只能看到一颗巨大的白球。
   * 所以贴近到补丁生效的高度时，把本体的 mesh / 云壳让开，地平线交给补丁自己弯。
   */
  takeOver (body, on) {
    if (!body) return
    if (on) {
      if (body._takeOver === undefined) {
        body._takeOver = {
          mesh: body.mesh ? body.mesh.visible : true,
          clouds: body.clouds ? body.clouds.visible : false
        }
      }
      if (body.mesh) body.mesh.visible = false
      if (body.clouds) body.clouds.visible = false
    } else if (body._takeOver !== undefined) {
      if (body.mesh) body.mesh.visible = body._takeOver.mesh
      if (body.clouds) body.clouds.visible = body._takeOver.clouds
      body._takeOver = undefined
    }
  }

  /**
   * 每帧：挑最近的一颗有地形的行星，把补丁摆到飞船正下方。
   * 只在高度低于 0.34R 时出现，越高越被大气尘吃掉（uHaze），不会突然"啪"地弹出来。
   */
  update (shipPos, bodies, camera, sunPos, dt) {
    // 真实尺度（地球半径 1.36e6 u）下，地形补丁的顶点/片元着色器都在 1e6 量级的
    // 物体坐标上工作：uAmp 到了 1e4、uExtent 到了 1e6，float32 只剩几位有效数字，
    // 结果是整屏低频色块（实测 docs/80-b）而不是山脊与地平线。
    // 在补齐「行星局部原点 + 相对坐标 + 按 uExtent 归一化的噪声频率」之前，
    // 近景交给球壳 + 云层，至少是干净的地球/火星贴图。
    // 对应待办：#26 地表补丁改为行星局部坐标。
    if (!this._trueScaleWarned) {
      this._trueScaleWarned = true
      console.warn('[terrain] 真实尺度下地形补丁暂停（float32 精度），近景由球壳接管')
    }
    if (this.active) { this.hide(this.active); this.active = null }
    this.sky.visible = false
    return
    /* eslint-disable no-unreachable */
    let best = null
    let bd = Infinity
    for (const b of bodies) {
      if (!b.terrainCfg) continue
      const d = shipPos.distanceTo(b.holder.position)
      if (d < bd) { bd = d; best = b }
    }

    if (!best) { this.deactivate(); return }
    const R = best.dispRadius
    const groundR = best.groundR || R
    const alt = bd - groundR
    const cfg = best.terrainCfg
    const on = alt < R * 0.34 && alt > -R * 0.5

    if (!on) {
      if (this.active) { this.hide(this.active); this.active = null }
      this.sky.visible = false
      this.alt = alt
      return
    }

    if (this.active !== best) {
      if (this.active) this.hide(this.active)
      this.ensure(best)
      this.active = best
    }
    this.takeOver(best, true)
    const T = best._terrain
    if (!T) return

    // ── 补丁摆位：行星局部坐标 ────────────────────────────────────────
    _m1.copy(best.tilt.matrixWorld).invert()
    _v1.copy(shipPos).applyMatrix4(_m1)          // 已经除掉 scaleK，回到未缩放局部系
    if (_v1.lengthSq() < 1e-6) _v1.set(0, 1, 0)
    _v1.normalize()

    // 补丁尺寸跟着高度走：至少要盖过地平线，否则能看见补丁的边、天上有块"断崖"
    // 视距 = sqrt(2*R*alt)，乘 1.75 让远端沉到地平线以下去
    const horizon = Math.sqrt(Math.max(0, 2 * R * Math.max(alt, 1)))
    const halfW = Math.min(R * 3.0, Math.max(R * 0.55, horizon * 1.75))
    T.patch.material.uniforms.uExtent.value = halfW / (best.scaleK || 1)
    T.patch.material.uniforms.uR.value = best.radius

    T.patch.position.copy(_v1).multiplyScalar(best.radius)
    T.patch.quaternion.copy(_q1.setFromUnitVectors(_Y, _v1))
    T.patch.updateMatrix()
    T.patch.visible = true
    T.patch.material.uniforms.uPatchMat.value.copy(T.patch.matrix)
    T.patch.material.uniforms.uTime.value += dt

    // ── 光照方向 ──────────────────────────────────────────────────────
    _v2.copy(sunPos).sub(best.holder.position).normalize()   // 世界空间
    const upW = _v1.clone().applyQuaternion(best.tilt.getWorldQuaternion(_q1)).normalize()
    const sunH = _v2.dot(upW)

    const u = T.patch.material.uniforms
    u.uSunDir.value.copy(_v2)
    // 日出日落时阳光偏红：太阳高度越低，光色越暖
    const warm = 1 - Math.min(1, Math.max(0, sunH * 2.4 + 0.35))
    u.uSunColor.value.setRGB(1.0, 0.94 - warm * 0.24, 0.86 - warm * 0.40)

    // 大气尘：低空浓、高处淡；同时决定地平线的雾色
    const hz = Math.min(1, Math.max(0, alt / (R * 0.34)))
    u.uHaze.value = hz * hz * 0.75
    const day = Math.min(1, Math.max(0, sunH * 1.6 + 0.42))
    const hazeColor = new THREE.Color(cfg.haze).multiplyScalar(0.10 + 0.92 * day)
    u.uHazeColor.value.copy(hazeColor)
    u.uFogK.value = cfg.fog / Math.max(0.35, 1 - hz * 0.55)

    // 散点（树/石）共用光照与高度
    for (const sc of [T.trees, T.rocks]) {
      if (!sc) continue
      sc.visible = true
      sc.material.uniforms.uSunDir.value.copy(_v2)
      sc.material.uniforms.uFar.value = R * 1.5
    }
    if (T.trees) T.trees.material.uniforms.uLife.value = cfg.life

    // ── 天空穹顶 ──────────────────────────────────────────────────────
    // 浓度跟着真实大气厚度走：出了壳就是黑的（外部视角交给大气散射壳），
    // 所以高空能看到黑天 + 亮边，落进壳里天空才慢慢变蓝。
    const atmoTop = R * (cfg.atmoTop || 0.07)
    const dens = Math.min(1, Math.max(0, 1 - alt / (atmoTop * 1.05)))
    this.sky.visible = dens > 0.015
    if (this.sky.visible) {
      const s = this.skyMat.uniforms
      s.uDensity.value = Math.pow(dens, 0.75)
      s.uSunDir.value.copy(_v2)
      s.uSunHeight.value = sunH
      s.uZenith.value.set(cfg.skyZenith)
      s.uHorizon.value.set(cfg.skyHorizon)
      s.uSunColor.value.setRGB(1.0, 0.96 - warm * 0.22, 0.88 - warm * 0.40)
      this.sky.position.copy(camera.position)
    }

    this.alt = alt
  }

  deactivate () {
    if (this.active) { this.hide(this.active); this.active = null }
    this.sky.visible = false
  }

  dispose () {
    if (this.sky) {
      this.sky.geometry.dispose()
      this.skyMat.dispose()
    }
  }
}

