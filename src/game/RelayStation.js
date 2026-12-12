import * as THREE from 'three'
import { AU, SUN_RADIUS, TAU } from './constants.js'

/** 中继站「赫利俄斯之眼」 */
export class RelayStation {
  constructor (scene, position) {
    this.group = new THREE.Group()
    this.group.position.copy(position)
    scene.add(this.group)
    this.time = 0

    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa6b4, metalness: 0.95, roughness: 0.35 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c333d, metalness: 0.8, roughness: 0.5 })
    const glow = new THREE.MeshBasicMaterial({ color: 0x5ce0ff })

    // 主轴
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 22, 16), steel)
    spine.rotation.z = Math.PI / 2
    this.group.add(spine)

    // 环
    this.ring = new THREE.Group()
    const torus = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.42, 12, 64), steel)
    this.ring.add(torus)
    const torus2 = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.14, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0x2ad0ff }))
    torus2.position.z = 0.7
    this.ring.add(torus2)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU
      const arm = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.16, 0.16), dark)
      arm.position.set(Math.cos(a) * 3.7, Math.sin(a) * 3.7, 0)
      arm.rotation.z = a
      this.ring.add(arm)
    }
    this.ring.rotation.y = Math.PI / 2
    this.group.add(this.ring)

    // 舱段
    for (const x of [-8, 0, 8]) {
      const mod = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 3.2, 18), dark)
      mod.rotation.z = Math.PI / 2
      mod.position.x = x
      this.group.add(mod)
    }

    // 散热板
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(9, 0.1, 4), new THREE.MeshStandardMaterial({
        color: 0x3a4654, metalness: 0.8, roughness: 0.55
      }))
      p.position.set(0, s * 4.6, 0)
      p.rotation.x = s * 0.2
      this.group.add(p)
    }

    // 信标灯
    this.beacons = []
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), glow.clone())
      b.position.set(Math.cos(a) * 7.5, Math.sin(a) * 7.5, 0)
      this.ring.add(b)
      this.beacons.push(b)
    }

    // 对接引导光柱
    const spriteTex = (() => {
      const c = document.createElement('canvas')
      c.width = c.height = 128
      const ctx = c.getContext('2d')
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
      g.addColorStop(0, 'rgba(160,240,255,1)')
      g.addColorStop(0.4, 'rgba(60,180,255,0.35)')
      g.addColorStop(1, 'rgba(20,90,180,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 128, 128)
      return new THREE.CanvasTexture(c)
    })()
    this.guide = new THREE.Sprite(new THREE.SpriteMaterial({
      map: spriteTex, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false
    }))
    this.guide.scale.setScalar(21)
    this.group.add(this.guide)

    this.light = new THREE.PointLight(0x66ddff, 3, 260, 2)
    this.group.add(this.light)
  }

  update (dt, elapsed) {
    this.time += dt
    this.ring.rotation.z += dt * 0.16
    const blink = 0.35 + 0.65 * Math.abs(Math.sin(elapsed * 1.6))
    for (const b of this.beacons) b.material.color.setRGB(0.3 * blink, 0.85 * blink, 1.0 * blink)
    this.guide.material.opacity = 0.25 + 0.12 * Math.sin(elapsed * 2.2)
  }
}

export const STATION_DISTANCE = 0.62 * AU