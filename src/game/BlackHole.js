import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

/**
 * 黑洞 —— 史瓦西时空里的光线追踪，不是一个"黑色球体贴图"。
 *
 * 参考 NASA《Black Holes》给出的事实：
 *   · 事件视界 r = rs = 2GM/c²，是"光也逃不出去"的边界，不是一张表面；
 *   · 吸积盘沿最内稳定圆轨道 ISCO = 3rs 收边，越往里越热、转得越快；
 *   · 黑洞的引力把盘**远端**的光弯到上下两侧，所以看起来像一圈绕过顶部的环；
 *   · 光子球在 1.5rs，视界的视直径因此被放大到 2.6rs 左右（阴影比视界大）；
 *   · 盘的一侧朝我们转过来会**增亮发蓝**（相对论集束），另一侧发暗发红；
 *   · 往里掉会被潮汐撕开（"面条化"）。
 *
 * 实现：逐像素积分零测地线
 *   d²x/dλ² = −1.5·h²·x / r⁵  (h = |x × v| 守恒，单位取 M = 1，此时 rs = 2)
 * 每次穿过赤道面就在那里采样吸积盘。所有量都以 M 为单位，世界尺度由 uM 换算。
 */

const VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  uniform vec3 uOrigin;     // 本体的世界位置
  varying vec3 vLocal;
  void main () {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vLocal = wp.xyz - uOrigin;
    gl_Position = projectionMatrix * viewMatrix * wp;
	#include <logdepthbuf_vertex>

  }
`

const FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uCam;        // 相机在本体局部坐标
  uniform vec3 uOrigin;     // 本体的世界位置（顶点着色器共用）
  uniform vec3 uAxis;       // 盘面法向（局部）
  uniform float uM;         // 1 个 M 等于多少世界单位（rs = 2M）
  uniform float uTime;
  uniform float uDiskIn;    // ISCO，单位 M
  uniform float uDiskOut;
  uniform float uGain;
  varying vec3 vLocal;

  ${NOISE_GLSL}

  const float B_CRIT = 5.196152;   // 3√3：阴影视半径（M=1）

  float fbm3 (vec3 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  // 盘温 → 颜色：暗红 → 橙 → 金白 → 蓝白（多普勒增亮的一侧会冲到蓝白）
  vec3 tempColor (float x) {
    vec3 c = mix(vec3(0.42, 0.08, 0.03), vec3(1.00, 0.42, 0.10), smoothstep(0.0, 0.40, x));
    c = mix(c, vec3(1.00, 0.82, 0.52), smoothstep(0.34, 0.72, x));
    c = mix(c, vec3(0.78, 0.90, 1.00), smoothstep(0.74, 1.0, x));
    return c;
  }

  // 程序化天空：银道带 + 两层星点。只用来接住"被弯过之后逃出去"的光线，
// 所以它不需要和背景的真实星表对得上——强度压得很低，读起来就是被拉弯的星海。
  float h21 (vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

  vec3 skyColor (vec3 d) {
    float lat = dot(d, uAxis);                       // 银道面纬度
    float band = exp(-pow(lat / 0.26, 2.0));
    // 带的内部再叠一层噪声状的暗尘，避免一条均匀的亮带
    float dust = 0.55 + 0.45 * snoise(d * 7.0);
    vec3 col = vec3(0.075, 0.070, 0.115) * (0.22 + band * 1.15 * dust);

    for (int k = 0; k < 2; k++) {
      float sc = (k == 0) ? 52.0 : 155.0;
      vec3 p = d * sc;
      vec3 id = floor(p);
      vec3 f = fract(p) - 0.5;
      float h = h21(id.xy + id.z * 3.73);
      if (h > 0.9) {
        vec3 o = vec3(h21(id.xy + 1.3), h21(id.yz + 2.1), h21(id.zx + 3.3)) - 0.5;
        float dd = length(f - o * 0.55);
        float st = smoothstep(0.17, 0.0, dd) * (0.35 + 1.5 * (h - 0.9) * 10.0);
        vec3 tint = mix(vec3(0.66, 0.78, 1.0), vec3(1.0, 0.86, 0.66), h21(id.xy + 7.7));
        col += tint * st * (k == 0 ? 1.0 : 0.55);
      }
    }
    return col;
  }

  // 盘面采样：返回 (颜色, 不透明度)
  vec4 sampleDisk (vec3 p, vec3 rayVel) {
    float rr = length(p);
    if (rr < uDiskIn * 0.94 || rr > uDiskOut) return vec4(0.0);

    float u = rr / uDiskIn;                       // 1 = 内缘
    float phi = atan(p.z, p.x);

    // 差速旋转。这里用**有界**的扭转量而不是 uTime·ω：真实的盘剪会随时间长出
// 无限细的绕臂，几十秒后就退化成一根根辐射状纤维。抖动的幅度封在 0.55 rad 以内，
// 靠热斑自己绕行来表达转速，纹理始终是一团团气。
    float shear = 0.55 * sin(uTime * 0.35) * pow(max(u, 1.0), -0.22);
    // 在真实的盘面坐标上做噪声，再按各半径的角速度反向旋转 —— 差速剪切自己会把
    // 团块拉成螺旋。坐标本身连续，所以 ±π 处不会留接缝。
    vec2 pp = vec2(cos(phi), sin(phi)) * rr;
    float ca = cos(shear), sa = sin(shear);
    vec2 sp = vec2(pp.x * ca - pp.y * sa, pp.x * sa + pp.y * ca);
    float n1 = fbm3(vec3(sp * 0.40, uTime * 0.06));          // 大团块
    float n2 = fbm3(vec3(sp * 0.86, 3.7 + uTime * 0.09));    // 中等结构

    // 外缘用噪声打碎：盘边不是一刀切出来的圆
    float edge = uDiskOut * (0.84 + 0.16 * (n1 * 0.5 + 0.5));
    if (rr < uDiskIn * 0.90 || rr > edge) return vec4(0.0);

    float dens = 0.62 + n1 * 0.52 + n2 * 0.22;
    // 螺旋纹：盘面是一圈圈绕出去的丝，不是一团羽毛。三条臂随半径慢慢拧，
    // 再乘上噪声的相位扰动，丝才会粗细不匀、断断续续。
    float spiral = 0.5 + 0.5 * sin(6.2831853 * (u * 2.2 - phi / 6.2831853 * 3.0) + n1 * 2.6 + uTime * 0.22);
    dens *= mix(0.52, 1.30, spiral * spiral);
    dens *= mix(1.25, 0.55, smoothstep(1.0, 2.9, u));   // 内密外疏

    // 三个绕行的热斑：盘不是一张均匀的唱片，亮团真的在转，肉眼才看得出"在动"
    float spot = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float ru = 1.12 + fk * 0.58;                      // 热斑所在半径（内缘的倍数）
      float a = uTime * (1.55 / pow(ru, 1.5)) + fk * 2.1;
      float dphi = mod(atan(sin(phi - a), cos(phi - a)) + 3.14159265, 6.2831853) - 3.14159265;
      float dr = (u - ru) / (0.18 + fk * 0.06);
      float dp = dphi / (0.15 + fk * 0.06);
      spot += exp(-(dr * dr + dp * dp)) * (1.0 - fk * 0.16);
    }
    dens += spot * 1.05;
    dens = clamp(dens, 0.0, 1.55);
    dens *= smoothstep(edge, edge * 0.80, rr);
    dens *= smoothstep(uDiskIn * 0.90, uDiskIn * 1.04, rr);

    // 温度：T ∝ r^(-3/4)
    float t = pow(u, -0.75);
    // 内热外冷：内缘白热，外缘只剩暗橙
    float radial = mix(1.20, 0.30, smoothstep(1.0, 2.9, u));

    // 相对论多普勒：v = √(M/r)（c=1），沿开普勒方向
    vec3 velDir = normalize(cross(uAxis, p));
    float beta = min(0.75, sqrt(1.0 / rr));
    vec3 rayDir = normalize(uCam - p);            // 光子从盘飞向相机
    float gamma = 1.0 / sqrt(1.0 - beta * beta);
    float dop = 1.0 / (gamma * (1.0 - beta * dot(velDir, rayDir)));
    // 引力红移
    float grav = sqrt(max(0.05, 1.0 - 2.0 / rr));
    float g = clamp(dop * grav, 0.12, 3.4);

    vec3 col = tempColor(clamp(t * g * 0.82, 0.0, 1.0));
    // 集束：比强度 ∝ g³，肉眼看到的亮度差距远大于颜色差距
    float bright = pow(g, 2.7) * 1.05;

    // 盘不是一张纸：斜着穿过它走的路更长 → 光学厚度更大。
    // 侧看时盘会自己"厚"起来，正对着看才薄，这是体积感的来源。
    float cosI = max(0.16, abs(dot(normalize(rayVel), uAxis)));
    float tau = dens * 1.25 / cosI;
    float aa = 1.0 - exp(-tau);
    return vec4(col * bright * dens * radial * (0.55 + 0.55 * aa), aa * 0.97);
  }

  void main () {
	#include <logdepthbuf_fragment>

    vec3 cam = uCam / uM;
    vec3 pos = vLocal / uM;
    vec3 vel = normalize(pos - cam);
    float h2 = dot(cross(pos, vel), cross(pos, vel));

    vec3 col = vec3(0.0);
    float alpha = 0.0;
    bool captured = false;

    vec3 prev = pos;
    float prevY = dot(pos, uAxis);

    for (int i = 0; i < 190; i++) {
      float r = length(pos);
      // 自适应步长：靠近黑洞时细，远处粗
      float dt = clamp(0.075 * r, 0.02, 6.0);
      vec3 acc = -1.5 * h2 * pos / pow(max(r, 0.001), 5.0);
      vel += acc * dt;
      prev = pos;
      prevY = dot(pos, uAxis);
      pos += vel * dt;

      float ny = dot(pos, uAxis);
      if (prevY * ny < 0.0) {
        // 穿过盘面：线性插值出交点
        float f = prevY / (prevY - ny);
        vec3 hit = mix(prev, pos, f);
        vec4 s = sampleDisk(hit, vel);
        if (s.a > 0.001) {
          col += s.rgb * (1.0 - alpha);
          alpha += s.a * (1.0 - alpha);
        }
      }
      if (length(pos) < 2.02) { captured = true; break; }     // 进入视界（rs = 2M）
      if (length(pos) > 42.0 && dot(pos, vel) > 0.0) break;   // 逃逸

      // 极向喷流：沿盘轴拉出去的双锥，越远越粗。它和盘一样是体积发射，
      // 所以会被同一套测地线弯折，侧看时会被阴影挡掉一半。
      float ax = dot(pos, uAxis);
      float aa = abs(ax);
      if (aa > 2.4) {
        float cyl = length(pos - ax * uAxis);
        float w = 0.5 + 0.17 * aa;
        float prof = exp(-pow(cyl / w, 2.0)) * smoothstep(2.4, 4.4, aa) * exp(-aa * 0.055);
        float knots = 0.45 + 0.55 * sin(aa * 2.3 + uTime * 1.9 + cyl * 1.2);
        vec3 jc = mix(vec3(0.38, 0.62, 1.0), vec3(0.86, 0.95, 1.0), knots);
        float em = prof * knots * dt * 0.075;
        col += jc * em * (1.0 - alpha);
        alpha += min(0.35, em * 0.9);
      }
    }

    float b = sqrt(h2);

    // 逃逸的光要落回真实的天空：这里用积分出来的方向去查一张程序化星图。
    // 因为方向本身就是被引力弯过的，绕在阴影边上的星环是它自己长出来的，不是画上去的。
    if (!captured) {
      float w = smoothstep(10.0, 3.4, b);
      if (w > 0.003) {
        vec3 sky = skyColor(normalize(vel));
        col += sky * (1.0 - alpha) * w;
        alpha = max(alpha, w * 0.96);
      }
    }

    if (captured) {
      // 视界：光进去了就出不来。注意**不能**把 col 清零 ——
      // 一路掠过的盘面（比如挡在阴影前面的近端）打进眼睛的光已经记账了，
      // 清掉就会出现"近侧吸积盘凭空断掉"的假象。
      // 但也不能全留着：阴影中心必须真的是黑的，否则整块变成一坨棕色雾。
      float sh = smoothstep(0.0, B_CRIT, b);
      col *= mix(0.03, 0.62, sh * sh);
      alpha = 1.0;
    }

    // 光子环：绕行 1~2 圈才逃出来的那部分光，形成阴影边缘的细亮环。
    // 加一点随时间起伏的抖动，它才像在"活着"而不是一圈打印出来的描边。
    float flick = 0.86 + 0.14 * sin(uTime * 3.1 + b * 40.0);
    float ring = exp(-pow((b - B_CRIT) / 0.055, 2.0));
    if (ring > 0.004) {
      col += vec3(1.0, 0.84, 0.62) * ring * 0.62 * flick * uGain;
      alpha = max(alpha, clamp(ring * 0.92, 0.0, 1.0));
    }

    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col * uGain / max(alpha, 0.35), min(1.0, alpha));
    #include <colorspace_fragment>
  }
`

export class BlackHole {
  constructor (scene, opts = {}) {
    this.scene = scene
    this.position = opts.position ? opts.position.clone() : new THREE.Vector3()
    // 视界半径（世界单位）。人马座 A* 的 rs ≈ 0.085 AU；
    // 这里按游戏尺度取 1 个"可玩"的量级，直径远大于飞船，但仍然能整个装进视野
    this.rs = opts.rs || 150
    this.M = this.rs / 2
    this.diskIn = 3.0      // ISCO = 3rs = 6M
    this.diskOut = 8.0     // 盘外缘 8rs
    this.barrier = this.rs * 15   // 挡板：刚好在盘缘外面，所以永远能看到完整结构
    this.tilt = opts.tilt !== undefined ? opts.tilt : 0.42

    this.group = new THREE.Group()
    this.group.position.copy(this.position)
    scene.add(this.group)

    const m = this.M
    this.uniforms = {
      uCam: { value: new THREE.Vector3() },
      uOrigin: { value: this.position.clone() },
      uAxis: { value: new THREE.Vector3(Math.sin(this.tilt), Math.cos(this.tilt), 0).normalize() },
      uM: { value: m },
      uTime: { value: 0 },
      uDiskIn: { value: this.diskIn * 2 },
      uDiskOut: { value: this.diskOut * 2 },
      uGain: { value: 1.0 }
    }
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    })
    // 一个永远面向相机的方片：它只负责"提供一组视线方向"，真正的画面全在片元里算
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat)
    this.quad.frustumCulled = false
    this.quad.renderOrder = 40
    this.group.add(this.quad)

    // 远处的定位光点：从几万单位外也能一眼找到银心
    this.marker = this.makeMarker()
    this.group.add(this.marker)

    this._v = new THREE.Vector3()
    this._v2 = new THREE.Vector3()
    this.state = { dist: Infinity, rs: 0, shadow: 0, dilation: 1, inside: false }
  }

  makeMarker () {
    const S = 128
    const cv = document.createElement('canvas')
    cv.width = cv.height = S
    const ctx = cv.getContext('2d')
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    g.addColorStop(0.00, 'rgba(255,244,226,0.95)')
    g.addColorStop(0.10, 'rgba(255,196,120,0.55)')
    g.addColorStop(0.30, 'rgba(255,140,70,0.16)')
    g.addColorStop(0.68, 'rgba(120,80,220,0.05)')
    g.addColorStop(1.00, 'rgba(40,20,80,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, S, S)
    const tex = new THREE.CanvasTexture(cv)
    tex.colorSpace = THREE.SRGBColorSpace
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    }))
    sp.scale.setScalar(this.rs * 26)
    return sp
  }

  /** 每帧：方片面向相机、铺满需要覆盖的视角，并回填引力状态 */
  update (dt, elapsed, camera, shipPos) {
    this.uniforms.uTime.value = elapsed

    const d = camera.position.distanceTo(this.group.position)
    // 方片放到相机与黑洞之间一半的位置，尺寸按"要覆盖多大的视角"倒推。
    // 这样相机贴近时不会跑到方片后面去（否则整块画面会消失）
    const half = 0.5 * d
    const halfAngle = Math.min(1.05, Math.max(0.10,
      Math.atan((this.diskOut * 2 * this.M * 1.15) / Math.max(d, 1))))
    const size = half * Math.tan(halfAngle)
    this.quad.position.copy(camera.position).addScaledVector(
      this._v.copy(this.group.position).sub(camera.position).normalize(), half)
    this.quad.position.sub(this.group.position)   // 局部坐标
    this.quad.quaternion.copy(camera.quaternion)
    this.quad.scale.set(size, size, 1)
    this.quad.visible = d > this.barrier * 0.55

    // 相机位置换算到本体局部（group 只有平移，没有旋转）
    this.uniforms.uCam.value.copy(camera.position).sub(this.group.position)

    // 远处光点渐隐：近了以后盘自己会亮，不需要它
    this.marker.scale.setScalar(this.rs * 26)
    this.marker.material.opacity = Math.min(1, Math.max(0, (d - this.diskOut * 2 * this.M) / (this.rs * 60)))
    this.marker.visible = this.marker.material.opacity > 0.01

    if (shipPos) {
      const r = shipPos.distanceTo(this.group.position)
      const dil = Math.sqrt(Math.max(0.02, 1 - this.rs / Math.max(r, this.rs * 1.001)))
      // 每帧换新对象：Vue 那边才会跟着重渲染
      this.state = {
        dist: r,
        rs: this.rs,
        shadow: this.rs * 2.6,
        dilation: dil,
        inside: r < this.barrier,
        approach: 1 - Math.min(1, Math.max(0, (r - this.barrier) / (this.rs * 120)))
      }
    }
    return this.state
  }

  /**
   * 引力：GM/r²。游戏里不需要真把船吸成面条，但靠近时得能感觉到"被拽"，
   * 而且越近拽得越狠 —— 掠过去一次就知道这玩意儿有多重。
   */
  gravity (pos, out) {
    out.copy(this.group.position).sub(pos)
    const r = out.length()
    if (r < 1e-3 || r > this.rs * 90) return 0
    out.multiplyScalar(1 / r)
    // 让 r = 4rs 处约 12 u/s²，足够在掠过时被明显拉偏
    const a = (12 * Math.pow(this.rs * 4, 2)) / (r * r)
    return Math.min(a, 90)    // 上限：别在极小距离上炸掉积分
  }
}





