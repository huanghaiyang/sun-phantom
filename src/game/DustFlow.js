import * as THREE from 'three'
import { clamp } from './constants.js'

/**
 * 星际尘埃速度流。
 *
 * 真空里没有参照物，飞得再快也像静止 —— 这是太空游戏最容易失去速度感的地方。
 * 这里在飞船周围铺一层 720 条尘埃线，沿相对速度方向被拉成线段：
 * 慢速几乎看不见，巡航拉成细丝，跃迁时整片空间被拉成雨。
 * 颜色取自当前星域的基色，走到哪一片星区，尘埃就换一种味道。
 */

const COUNT = 720
const HALF = 1500          // 尘埃盒半边长（以飞船为中心，越界即回收）

export class DustFlow {
  constructor (scene) {
    this.count = COUNT
    this.off = new Float32Array(COUNT * 3)
    this.size = new Float32Array(COUNT)

    const geo = new THREE.BufferGeometry()
    this.pos = new Float32Array(COUNT * 2 * 3)
    this.col = new Float32Array(COUNT * 2 * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3))

    this.mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true
    }))
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    scene.add(this.mesh)

    this.tint = new THREE.Color(0x9fc8ff)
    for (let i = 0; i < COUNT; i++) {
      this.off[i * 3] = (Math.random() * 2 - 1) * HALF
      this.off[i * 3 + 1] = (Math.random() * 2 - 1) * HALF
      this.off[i * 3 + 2] = (Math.random() * 2 - 1) * HALF
      this.size[i] = 0.45 + Math.random() * 1.55
    }
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} shipPos
   * @param {THREE.Vector3} vel      飞船速度（世界单位/秒）
   * @param {THREE.Vector3} forward
   * @param {object} sector          当前星域（a/b/c 三组基色）
   * @param {number} warpK           跃迁强度 0..1
   * @param {number} boost           加力 0..1
   */
  update (dt, shipPos, vel, forward, sector, warpK = 0, boost = 0) {
    const speed = vel.length()
    if (speed < 3 && warpK < 0.01) {
      this.mesh.visible = false
      return
    }
    this.mesh.visible = true

    // 流向：优先用速度矢量，静止时退化为机头方向
    let dx, dy, dz
    if (speed > 1e-3) {
      dx = vel.x / speed; dy = vel.y / speed; dz = vel.z / speed
    } else {
      dx = forward.x; dy = forward.y; dz = forward.z
    }

    // 星域基色 → 尘埃色：拉高亮度后混一点白，避免整片单色
    const a = sector && sector.a ? sector.a : [0.45, 0.62, 0.9]
    const tr = clamp(a[0] * 0.85 + 0.15, 0, 1)
    const tg = clamp(a[1] * 0.85 + 0.17, 0, 1)
    const tb = clamp(a[2] * 0.85 + 0.22, 0, 1)

    const flow = speed * (0.55 + boost * 0.35 + warpK * 1.6)
    const drift = dt * flow
    const gain = clamp((speed - 8) / 220, 0, 1) * (0.85 + warpK * 1.5 + boost * 0.3)

    const P = this.pos
    const C = this.col
    const off = this.off
    const px = shipPos.x, py = shipPos.y, pz = shipPos.z

    for (let i = 0; i < COUNT; i++) {
      const i3 = i * 3
      // 尘埃相对飞船向后流
      off[i3] -= dx * drift
      off[i3 + 1] -= dy * drift
      off[i3 + 2] -= dz * drift

      const along = off[i3] * dx + off[i3 + 1] * dy + off[i3 + 2] * dz
      if (along < -HALF) {
        // 从前方重新流入（沿流向越过盒子，横向位置保留 → 不会扎堆）
        off[i3] += dx * HALF * 2
        off[i3 + 1] += dy * HALF * 2
        off[i3 + 2] += dz * HALF * 2
      } else if (along > HALF * 1.4) {
        off[i3] -= dx * HALF * 2
        off[i3 + 1] -= dy * HALF * 2
        off[i3 + 2] -= dz * HALF * 2
      }

      const len = Math.min(280, (2.2 + speed * 0.055) * this.size[i] * (1 + warpK * 3.2 + boost * 0.5))

      const hx = px + off[i3]
      const hy = py + off[i3 + 1]
      const hz = pz + off[i3 + 2]

      const j = i * 6
      P[j] = hx
      P[j + 1] = hy
      P[j + 2] = hz
      P[j + 3] = hx - dx * len
      P[j + 4] = hy - dy * len
      P[j + 5] = hz - dz * len

      // 盒边缘淡出，避免尘埃在边界上凭空出现 / 消失
      const mx = Math.max(Math.abs(off[i3]), Math.abs(off[i3 + 1]), Math.abs(off[i3 + 2]))
      const edge = clamp((HALF * 0.98 - mx) / (HALF * 0.22), 0, 1)
      const k = gain * edge * (0.55 + this.size[i] * 0.35)

      C[j] = tr * k
      C[j + 1] = tg * k
      C[j + 2] = tb * k
      C[j + 3] = tr * k * 0.06
      C[j + 4] = tg * k * 0.06
      C[j + 5] = tb * k * 0.06
    }

    this.mesh.geometry.attributes.position.needsUpdate = true
    this.mesh.geometry.attributes.color.needsUpdate = true
  }
}