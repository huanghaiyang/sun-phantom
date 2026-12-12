import * as THREE from 'three'
import { TAU, GALAXY_RADIUS } from './constants.js'
import { SECTORS } from './sector.js'

/**
 * 彩色气云层：几十张超大尺度的半透明云絮贴在银河盘上。
 * 星空穹顶负责"底色"，它负责"看得见的一团团颜色"—— 近处飞过时的视差很强。
 */

function nebulaTexture (seed) {
  const S = 128
  const cv = document.createElement('canvas')
  cv.width = cv.height = S
  const ctx = cv.getContext('2d')
  ctx.clearRect(0, 0, S, S)
  let a = seed >>> 0
  const rand = () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // 叠几十个软圆斑 → 云絮状
  for (let i = 0; i < 46; i++) {
    const cx = S * (0.2 + rand() * 0.6)
    const cy = S * (0.2 + rand() * 0.6)
    const r = 6 + rand() * 30
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    const alpha = 0.030 + rand() * 0.075
    g.addColorStop(0, `rgba(255,255,255,${alpha})`)
    g.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.45})`)
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fill()
  }
  // 边缘压暗，避免看到方形贴图边界
  const mask = ctx.createRadialGradient(S / 2, S / 2, S * 0.18, S / 2, S / 2, S * 0.5)
  mask.addColorStop(0, 'rgba(0,0,0,0)')
  mask.addColorStop(1, 'rgba(0,0,0,0.55)')
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = mask
  ctx.fillRect(0, 0, S, S)
  ctx.globalCompositeOperation = 'source-over'

  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export class NebulaField {
  constructor (scene) {
    this.group = new THREE.Group()
    scene.add(this.group)
    this.sprites = []
    this.tex = [nebulaTexture(11), nebulaTexture(77), nebulaTexture(413)]

    let a = 0x9e3779b9
    const rand = () => {
      a = (a + 0x6D2B79F5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }

    const pal = SECTORS.map(s => new THREE.Color(s.glow))

    for (let i = 0; i < 96; i++) {
      const ang = rand() * TAU
      const rf = 0.06 + Math.pow(rand(), 0.55) * 0.94
      const r = GALAXY_RADIUS * rf
      const y = (rand() - 0.5) * GALAXY_RADIUS * (i % 5 === 0 ? 0.24 : 0.06)
      const color = pal[Math.floor(rand() * pal.length)].clone()
      // 往白/暖方向抖一点，避免颜色太纯
      color.lerp(new THREE.Color(rand() > 0.5 ? 0xffffff : 0xffd9a8), rand() * 0.32)

      const mat = new THREE.SpriteMaterial({
        map: this.tex[i % 3],
        color,
        transparent: true,
        opacity: 0.18 + rand() * 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      })
      const sp = new THREE.Sprite(mat)
      sp.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r)
      const base = 20000 + rand() * 54000
      sp.scale.set(base, base * (0.7 + rand() * 0.6), 1)
      sp.material.rotation = rand() * TAU
      sp.userData.baseOpacity = mat.opacity
      sp.userData.baseScale = base
      this.group.add(sp)
      this.sprites.push(sp)
    }

    this._tmp = new THREE.Vector3()
    this.time = 0
  }

  update (dt, shipPos) {
    this.time += dt
    for (let i = 0; i < this.sprites.length; i++) {
      const sp = this.sprites[i]
      const d = sp.position.distanceTo(shipPos)
      // 贴脸时淡出：否则会糊成一片白墙
      const near = THREE.MathUtils.smoothstep(d, 6000, 26000)
      // 极远处压暗，避免整片天空都是雾
      const far = 1 - THREE.MathUtils.smoothstep(d, 260000, 420000) * 0.6
      sp.material.opacity = sp.userData.baseOpacity * near * far
      sp.visible = sp.material.opacity > 0.004
    }
  }
}