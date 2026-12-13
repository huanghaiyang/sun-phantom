import * as THREE from 'three'

/**
 * 大气突入：把飞船压进行星大气后的整套反馈 —— 激波鞘、烧蚀等离子、拖曳、结构应力、HUD 告警。
 *
 * 判定完全基于几何：飞船到行星中心的距离减去行星视觉半径就是高度，
 * 每颗行星的大气厚度按半径的比例给（地球 0.16R，火星只有 0.05R，气态行星 0.19R）。
 * 热流 q ≈ 密度^1.4 × 速度²，所以"慢速擦边"只是微亮，"高速直插"才会拉出整条等离子尾。
 */

// 大气层厚度（相对行星半径）。0 表示没有大气，突入无效果
const ATMO_SHELL = {
  mercury: 0,
  venus: 0.20,
  earth: 0.16,
  mars: 0.05,
  jupiter: 0.19,
  saturn: 0.18,
  uranus: 0.17,
  neptune: 0.17,
  moon: 0
}

// 每颗行星的等离子色（激波最热处 → 尾部）
const ATMO_COLOR = {
  venus: [0xffe6b0, 0xff5c10],
  earth: [0xf2fbff, 0x1d5be0],
  mars: [0xffc59a, 0xb03010],
  jupiter: [0xffdcae, 0xd9601a],
  saturn: [0xffe8c4, 0xc07820],
  uranus: [0xbdf3ff, 0x2f9ec8],
  neptune: [0xb8ccff, 0x2f45c8]
}

const _FWD = new THREE.Vector3(0, 0, -1)
const _WHITE = new THREE.Color(0xffffff)

const SHEATH_VERT = /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

  varying vec3 vN;
  varying vec3 vWP;
  varying vec3 vObj;
  varying vec2 vUv;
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

const SHEATH_FRAG = /* glsl */`#include <logdepthbuf_pars_fragment>

  precision highp float;
  uniform vec3 uHot;
  uniform vec3 uCool;
  uniform float uIntensity;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vWP;
  varying vec3 vObj;
  varying vec2 vUv;

  float hash (vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float vnoise (vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);
    return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
  }

  float fbm (vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }

  void main () {
	#include <logdepthbuf_fragment>

    vec3 N = normalize(vN);
    vec3 V = normalize(cameraPosition - vWP);
    // 0 = 机头，1 = 尾端
    float t = clamp(vUv.y, 0.0, 1.0);
    float rim = pow(1.0 - abs(dot(N, V)), 1.35);
    float turb = fbm(vec3(vObj.x * 5.5, vObj.y * 5.5, vObj.z * 0.85 - uTime * 3.4));
    float core = 1.0 - smoothstep(0.0, 0.7, t);
    float a = uIntensity * (0.04 + 0.30 * core + 0.62 * rim) * (0.30 + 0.95 * turb);
    a *= 1.0 - smoothstep(0.55, 0.94, t);
    a = clamp(a, 0.0, 0.46);
    vec3 c = mix(uHot, uCool, smoothstep(0.02, 0.72, t));
    c *= (0.72 + 0.62 * turb) * (1.0 + 0.45 * core);
    gl_FragColor = vec4(c, a);
  }
`

const PLANET_CN = {
  mercury: '水星', venus: '金星', earth: '地球', mars: '火星',
  jupiter: '木星', saturn: '土星', uranus: '天王星', neptune: '海王星'
}

export class Atmosphere {
  constructor (scene, camera) {
    this.group = new THREE.Group()
    this.group.matrixAutoUpdate = true
    scene.add(this.group)
    this.camera = camera
    this.time = 0
    this.q = 0
    this.planetId = null
    this.planetName = ''
    this.alt = 0
    this.depth = 0

    this.buildSheath()
    this.buildParticles()
    this.buildOverlay()
  }

  buildSheath () {
    // 等离子鞘 = 纺锤形旋转体（LatheGeometry）。用旋转体而不是锥体：
    // 锥体在顶点处是一堆退化三角形，配合长宽比极大的缩放会撕出硬边。
    const profile = [
      [0.02, 0.0], [0.30, 0.55], [0.62, 1.25], [0.88, 2.15],
      [1.0, 3.2], [0.92, 4.6], [0.70, 6.2], [0.40, 8.0],
      [0.18, 9.8], [0.05, 11.4], [0.0, 12.2]
    ].map(([r, y]) => new THREE.Vector2(r, y))
    const geo = new THREE.LatheGeometry(profile, 44)
    geo.rotateX(Math.PI / 2)          // 轴线转到 -Z 方向（船头）
    geo.translate(0, 0, -3.6)         // 机头尖端在 -3.6（船头外侧），尾部拖到 +6.8（缩放前）

    this.sheathMat = new THREE.ShaderMaterial({
      uniforms: {
        uHot: { value: new THREE.Color(0xe8f4ff) },
        uCool: { value: new THREE.Color(0x2f6fe0) },
        uIntensity: { value: 0 },
        uTime: { value: 0 }
      },
      vertexShader: SHEATH_VERT,
      fragmentShader: SHEATH_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    })
    this.sheath = new THREE.Mesh(geo, this.sheathMat)
    this.sheath.renderOrder = 4
    this.sheath.frustumCulled = false
    this.sheath.visible = false
    this.group.add(this.sheath)

    // 内层炽核：同一形体缩小 + 加性混合，让激波头部有白热内芯
    this.sheathCoreMat = this.sheathMat.clone()
    this.sheathCoreMat.blending = THREE.AdditiveBlending
    this.sheathCoreMat.depthWrite = false
    this.core = new THREE.Mesh(geo, this.sheathCoreMat)
    this.core.renderOrder = 5
    this.core.frustumCulled = false
    this.core.visible = false
    this.group.add(this.core)
    this._axis = new THREE.Quaternion()
    this._cA = new THREE.Color()
    this._cB = new THREE.Color()
    this._cM = new THREE.Color()
    this._v = new THREE.Vector3()
    this._v2 = new THREE.Vector3()

    // 机头驻点辉光
    const glow = this.makeGlow()
    this.noseGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0xffffff, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0
    }))
    this.noseGlow.scale.setScalar(2.4)
    this.noseGlow.visible = false
    this.group.add(this.noseGlow)
  }

  makeGlow () {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const ctx = c.getContext('2d')
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.25, 'rgba(255,238,208,0.85)')
    g.addColorStop(0.55, 'rgba(255,160,80,0.35)')
    g.addColorStop(1, 'rgba(255,120,40,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }

  makeSoft () {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const ctx = c.getContext('2d')
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,255,255,0.85)')
    g.addColorStop(0.28, 'rgba(255,250,240,0.5)')
    g.addColorStop(0.62, 'rgba(255,200,150,0.18)')
    g.addColorStop(1, 'rgba(255,170,110,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  }

  buildParticles () {
    this.count = 440
    const pos = new Float32Array(this.count * 3)
    const alpha = new Float32Array(this.count)
    const size = new Float32Array(this.count)
    for (let i = 0; i < this.count; i++) pos[i * 3 + 1] = 1e6 // 藏起来
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1))
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.makeGlow() } },
      vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

        attribute float aAlpha;
        attribute float aSize;
        varying float vA;
        void main () {
          vA = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * 300.0 / max(-mv.z, 1.0);
          gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

        }
      `,
      fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

        uniform sampler2D uMap;
        varying float vA;
        void main () {
	#include <logdepthbuf_fragment>

          vec4 t = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(t.rgb, t.a * vA);
          if (gl_FragColor.a < 0.01) discard;
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    this.points = new THREE.Points(geo, mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 5
    this.group.add(this.points)

    this.pPos = pos
    this.pAlpha = alpha
    this.pSize = size
    this.pVel = new Float32Array(this.count * 3)
    this.pLife = new Float32Array(this.count)
    this.pMaxLife = new Float32Array(this.count)
    this.emitAcc = 0
  }

  buildOverlay () {
    const hud = document.createElement('div')
    hud.id = 'atmo-hud'
    hud.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'bottom:0', 'top:0',
      'pointer-events:none', 'z-index:40', 'opacity:0',
      'transition:opacity .18s linear'
    ].join(';')

    const vignette = document.createElement('div')
    vignette.style.cssText = [
      'position:absolute', 'inset:0',
      'background:radial-gradient(ellipse at 50% 50%, rgba(255,120,30,0) 38%, rgba(255,96,20,.42) 82%, rgba(255,52,0,.72) 100%)',
      'mix-blend-mode:screen'
    ].join(';')
    hud.appendChild(vignette)

    const panel = document.createElement('div')
    panel.style.cssText = [
      'position:absolute', 'left:50%', 'bottom:72px', 'transform:translateX(-50%)',
      'min-width:322px', 'padding:10px 18px 11px',
      'border:1px solid rgba(255,138,64,.55)', 'border-radius:3px',
      'background:linear-gradient(180deg, rgba(30,12,4,.82), rgba(14,7,3,.9))',
      'box-shadow:0 0 24px rgba(255,110,30,.28)',
      'font-family:"JetBrains Mono", ui-monospace, monospace', 'color:#ffd7bd'
    ].join(';')
    panel.innerHTML = `
      <div style="font-size:11px;letter-spacing:.22em;color:#ff8a3c;margin-bottom:5px">
        大气突入 / ATMOSPHERIC ENTRY
      </div>
      <div data-planet style="font-size:14px;letter-spacing:.08em;color:#fff2e6">—</div>
      <div style="display:flex;gap:22px;margin-top:7px;font-size:11px;color:#c8a58c">
        <span>高度 <b data-alt style="color:#ffd7bd">—</b></span>
        <span>热流 <b data-q style="color:#ffb27a">0%</b></span>
        <span>阻力 <b data-drag style="color:#ffb27a">0%</b></span>
      </div>
      <div style="margin-top:7px;height:3px;background:rgba(255,160,90,.18);overflow:hidden">
        <div data-bar style="height:100%;width:0%;background:linear-gradient(90deg,#ffd9a8,#ff5a1a)"></div>
      </div>
      <div data-warn style="margin-top:7px;font-size:10px;letter-spacing:.16em;color:#ff5a2a;opacity:0">
        ⚠ 结构加热 · 拉起
      </div>`
    hud.appendChild(panel)
    document.body.appendChild(hud)

    this.hud = hud
    this.hudPlanet = panel.querySelector('[data-planet]')
    this.hudAlt = panel.querySelector('[data-alt]')
    this.hudQ = panel.querySelector('[data-q]')
    this.hudDrag = panel.querySelector('[data-drag]')
    this.hudBar = panel.querySelector('[data-bar]')
    this.hudWarn = panel.querySelector('[data-warn]')
  }

  /** 采样：找出飞船所在的大气（取最深的那个，双星/卫星重叠时不会打架） */
  sample (shipPos, bodies) {
    let best = null
    for (const b of bodies) {
      const id = b.data.id
      const frac = ATMO_SHELL[id] || 0
      if (frac <= 0) continue
      const center = b.holder.position
      const d = shipPos.distanceTo(center)
      // 用逼近放大后的实际半径 + 地形高度：行星靠近时会生长，大气壳也得跟着长，
      // 贴地飞行时"高度"要从脚下那块地算起，不是从球心
      const R = b.groundR || b.dispRadius || b.radius
      const alt = d - R
      const top = R * frac
      if (alt > top) continue
      const depth = 1 - Math.max(0, alt) / top
      if (!best || depth > best.depth) {
        best = { body: b, id, alt, top, depth }
      }
    }
    return best
  }

  update (dt, ship, bodies) {
    this.time += dt
    const hit = this.sample(ship.root.position, bodies)

    if (!hit) {
      this.q = Math.max(0, this.q - dt * 2.6)
      this.planetId = null
      this.depth = 0
      this.applyVisual(dt, ship, null)
      return { on: false, q: this.q, alt: 0, depth: 0, name: '' }
    }

    const speed = ship.velocity.length()
    const drag = Math.pow(hit.depth, 1.25)
    // 热流：密度^1.4 × 速度²（95 u/s 的常规极速算"基准入射速度"）
    const vk = Math.min(3.2, speed / 95)
    const target = Math.min(1, Math.pow(hit.depth, 1.2) * vk * vk * 2.1)
    const lerp = 1 - Math.exp(-dt * (target > this.q ? 3.4 : 2.0))
    this.q += (target - this.q) * lerp

    this.planetId = hit.id
    this.planetName = PLANET_CN[hit.id] || hit.id
    this.alt = hit.alt
    this.depth = hit.depth
    this.drag = drag

    this.applyVisual(dt, ship, hit)
    return {
      on: this.q > 0.02,
      q: this.q,
      alt: hit.alt,
      depth: hit.depth,
      drag,
      name: this.planetName,
      id: hit.id
    }
  }

  applyVisual (dt, ship, hit) {
    const q = this.q
    const pos = ship.root.position
    const vel = ship.velocity
    const speed = vel.length()

    // 冲击锥
    const on = q > 0.015 && speed > 1
    this.sheath.visible = on
    this.core.visible = on
    this.noseGlow.visible = on
    if (on) {
      const dir = this._v.copy(vel).normalize()
      this.sheath.quaternion.copy(this._axis.setFromUnitVectors(_FWD, dir))
      this.sheath.position.copy(pos)
      const pair = ATMO_COLOR[this.planetId] || [0xbfe6ff, 0x4aa6ff]
      const rad = 0.95 + 2.1 * q
      const len = 0.82 + 1.1 * q
      this.sheath.scale.set(rad, rad, len)
      this.sheathMat.uniforms.uHot.value.setHex(pair[0])
      this.sheathMat.uniforms.uCool.value.setHex(pair[1])
      this.sheathMat.uniforms.uIntensity.value = Math.min(1, q * 1.55)
      this.sheathMat.uniforms.uTime.value = this.time

      this.core.visible = on
      this.core.quaternion.copy(this.sheath.quaternion)
      this.core.position.copy(pos)
      this.core.scale.set(rad * 0.55, rad * 0.55, len * 0.82)
      this.sheathCoreMat.uniforms.uHot.value.setHex(pair[0])
      this.sheathCoreMat.uniforms.uCool.value.setHex(pair[1])
      this.sheathCoreMat.uniforms.uIntensity.value = Math.min(1, q * 1.25) * 0.55
      this.sheathCoreMat.uniforms.uTime.value = this.time

      this.noseGlow.position.copy(pos).addScaledVector(dir, -3.6)
      this.noseGlow.scale.setScalar(1.6 + 7.5 * q)
      this.noseGlow.material.opacity = Math.min(0.85, q * 1.2)
      this.noseGlow.material.color.setHex(pair[0])
    }

    // 烧蚀粒子（沿速度反方向喷出）
    if (q > 0.02 && speed > 2) {
      const dir = vel.clone().normalize()
      this.emitAcc += dt * (90 + 620 * q)
      const emit = Math.floor(this.emitAcc)
      this.emitAcc -= emit
      let spawned = 0
      for (let i = 0; i < this.count && spawned < emit; i++) {
        if (this.pLife[i] > 0) continue
        spawned++
        const i3 = i * 3
        // 沿船体后段喷出，形成等离子尾迹而不是散乱光点
        const ang = Math.random() * Math.PI * 2
        const rr = Math.sqrt(Math.random()) * (0.7 + 1.5 * q)
        const back = 1.2 + Math.random() * 3.8
        const cx = Math.cos(ang) * rr
        const cy = Math.sin(ang) * rr
        const jx = (Math.random() - 0.5) * 0.6
        const jy = (Math.random() - 0.5) * 0.6
        this.pPos[i3] = pos.x - dir.x * back + cx + jx
        this.pPos[i3 + 1] = pos.y - dir.y * back + cy + jy
        this.pPos[i3 + 2] = pos.z - dir.z * back + (Math.random() - 0.5) * 1.2
        const spread = 1.4 + 5 * q
        this.pVel[i3] = -dir.x * (16 + 46 * q) + cx * spread + (Math.random() - 0.5) * 2.4
        this.pVel[i3 + 1] = -dir.y * (16 + 46 * q) + cy * spread + (Math.random() - 0.5) * 2.4
        this.pVel[i3 + 2] = -dir.z * (16 + 46 * q) + (Math.random() - 0.5) * (spread + 2)
        this.pMaxLife[i] = 0.16 + Math.random() * 0.62
        this.pLife[i] = this.pMaxLife[i] * (0.55 + Math.random() * 0.45)
        this.pSize[i] = 0.24 + Math.random() * 0.78
      }
    }

    for (let i = 0; i < this.count; i++) {
      if (this.pLife[i] <= 0) { this.pAlpha[i] = 0; continue }
      this.pLife[i] -= dt
      const i3 = i * 3
      this.pPos[i3] += this.pVel[i3] * dt
      this.pPos[i3 + 1] += this.pVel[i3 + 1] * dt
      this.pPos[i3 + 2] += this.pVel[i3 + 2] * dt
      this.pVel[i3] *= 1 - dt * 1.6
      this.pVel[i3 + 1] *= 1 - dt * 1.6
      this.pVel[i3 + 2] *= 1 - dt * 1.6
      const k = Math.max(0, this.pLife[i] / this.pMaxLife[i])
      this.pAlpha[i] = k * k * Math.min(1, q * 1.6)
    }
    this.points.geometry.attributes.position.needsUpdate = true
    this.points.geometry.attributes.aAlpha.needsUpdate = true
    this.points.geometry.attributes.aSize.needsUpdate = true

    // HUD
    if (q > 0.02 && hit) {
      this.hud.style.opacity = String(Math.min(1, q * 1.9))
      this.hudPlanet.textContent = `${this.planetName} · 大气层`
      this.hudAlt.textContent = `${Math.max(0, this.alt).toFixed(1)} u`
      this.hudQ.textContent = `${Math.round(q * 100)}%`
      this.hudDrag.textContent = `${Math.round((this.drag || 0) * 100)}%`
      this.hudBar.style.width = `${Math.round(q * 100)}%`
      this.hudWarn.style.opacity = q > 0.62 ? '1' : '0'
    } else {
      this.hud.style.opacity = '0'
    }
  }

  reset () {
    this.q = 0
    this.planetId = null
    this.depth = 0
    for (let i = 0; i < this.count; i++) { this.pLife[i] = 0; this.pAlpha[i] = 0 }
    this.sheath.visible = false
    this.core.visible = false
    this.noseGlow.visible = false
    if (this.hud) this.hud.style.opacity = '0'
  }
}