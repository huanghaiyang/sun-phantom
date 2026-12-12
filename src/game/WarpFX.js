import * as THREE from 'three'
import { clamp, smoothstep } from './constants.js'

// 高速飞行时掠过镜头的星光拖尾 + 跃迁隧道
export class WarpFX {
  constructor (scene, count = 820) {
    this.count = count
    this.group = new THREE.Group()
    this.group.frustumCulled = false
    scene.add(this.group)

    this.base = new Float32Array(count * 3)   // x, y, z（相机局部）
    const pos = new Float32Array(count * 2 * 3)

    for (let i = 0; i < count; i++) {
      this.spawn(i, true)
    }
    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2000)

    this.material = new THREE.LineBasicMaterial({
      color: 0xbcdcff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false
    })
    this.lines = new THREE.LineSegments(this.geometry, this.material)
    this.lines.frustumCulled = false
    this.group.add(this.lines)

    this.glowMat = new THREE.SpriteMaterial({
      map: WarpFX.glowTexture(),
      color: 0xd8ecff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false
    })
    this.glow = new THREE.Sprite(this.glowMat)
    this.glow.position.set(0, 0, -40)
    this.glow.scale.setScalar(180)
    this.group.add(this.glow)

    this.warp = 0
  }

  static glowTexture () {
    if (WarpFX._tex) return WarpFX._tex
    const S = 128
    const cv = document.createElement('canvas')
    cv.width = cv.height = S
    const ctx = cv.getContext('2d')
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    g.addColorStop(0, 'rgba(255,255,255,0.85)')
    g.addColorStop(0.35, 'rgba(180,215,255,0.28)')
    g.addColorStop(1, 'rgba(120,170,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, S, S)
    WarpFX._tex = new THREE.CanvasTexture(cv)
    WarpFX._tex.colorSpace = THREE.SRGBColorSpace
    return WarpFX._tex
  }

  spawn (i, initial = false) {
    const a = Math.random() * Math.PI * 2
    const r = 45 + Math.pow(Math.random(), 0.6) * 520
    this.base[i * 3] = Math.cos(a) * r
    this.base[i * 3 + 1] = Math.sin(a) * r
    this.base[i * 3 + 2] = initial ? -60 - Math.random() * 840 : -900 - Math.random() * 120
  }

  update (dt, camera, speed, warp) {
    this.warp = clamp(warp, 0, 1)
    this.group.position.copy(camera.position)
    this.group.quaternion.copy(camera.quaternion)

    const drawSpeed = 30 + speed * 0.8 + this.warp * 9000
    const len = 3 + speed * 0.02 + this.warp * 240
    const reach = 1020

    const pos = this.geometry.attributes.position.array
    for (let i = 0; i < this.count; i++) {
      let z = this.base[i * 3 + 2] + drawSpeed * dt
      if (z > -40) {
        this.spawn(i, false)
        z = this.base[i * 3 + 2]
      }
      this.base[i * 3 + 2] = z
      const x = this.base[i * 3]
      const y = this.base[i * 3 + 1]
      const k = i * 6
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z
      pos[k + 3] = x; pos[k + 4] = y; pos[k + 5] = z - len
    }
    this.geometry.attributes.position.needsUpdate = true

    const sp = smoothstep(40, 1500, speed)
    this.material.opacity = clamp(sp * 0.22 + this.warp * 0.85, 0, 0.92)
    this.material.color.setRGB(
      0.62 + this.warp * 0.3,
      0.78 + this.warp * 0.18,
      1.0
    )
    this.glowMat.opacity = this.warp * 0.55
    this.glow.scale.setScalar(140 + this.warp * 380)
    this.glow.position.z = -40 - this.warp * 20
    // 拖尾整体缩放让近处的线条更长
    this.group.scale.setScalar(1 + this.warp * 0.35)
    this._reach = reach
  }
}

