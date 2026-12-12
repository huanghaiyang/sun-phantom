import * as THREE from 'three'
import { AU, clamp, TAU } from './constants.js'

/**
 * 第三方空战：两派不明战机在随机坐标互射。
 * 玩家只是旁观者 —— 它们不瞄准玩家、不对玩家造成伤害，
 * 但靠得太近时会被它们规避（jink）。
 */

const FACTION = [
  { key: 'amber', color: 0xffa354, glow: 0xffcf9a, name: '不明派系 A' },
  { key: 'cyan', color: 0x5fe0ff, glow: 0xbff2ff, name: '不明派系 B' }
]

const FIGHTER_HP = 140
const TRACER_DMG = 6
const MAX_TRACERS = 96
const MAX_BLASTS = 28

function glowTexture (r, g, b) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`)
  grad.addColorStop(0.32, `rgba(${r},${g},${b},0.45)`)
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export class Skirmish {
  constructor (scene, hooks = {}) {
    this.scene = scene
    this.hooks = hooks
    this.group = new THREE.Group()
    this.group.visible = false
    scene.add(this.group)

    this.active = false
    this.leaving = false
    this.life = 0
    this.duration = 62
    this.center = new THREE.Vector3()
    this.fighters = []
    this.kills = 0
    this.lead = 0    // 正数为 A 派占优

    this._buildShared()
    this._buildTracers()
    this._buildBlasts()
  }

  _buildShared () {
    // 共享几何：每架战机只 new 一遍材质引用
    this.geo = {
      hull: new THREE.ConeGeometry(5.2, 30, 6),
      wing: new THREE.BoxGeometry(36, 1.1, 11),
      stripe: new THREE.BoxGeometry(34, 0.55, 1.4),
      fin: new THREE.BoxGeometry(1.1, 8, 7),
      canopy: new THREE.SphereGeometry(2.7, 10, 8),
      tip: new THREE.SphereGeometry(1.1, 6, 6)
    }
    this.geo.hull.rotateX(-Math.PI / 2)   // 机头指向 -Z

    this.engineTex = glowTexture(190, 230, 255)
    this.sparkTex = glowTexture(255, 220, 170)
    this.blastTex = glowTexture(255, 236, 205)

    this.bodyMat = FACTION.map(f => new THREE.MeshStandardMaterial({
      color: 0x3d4854, metalness: 0.85, roughness: 0.38,
      emissive: new THREE.Color(f.color).multiplyScalar(0.16)
    }))
    this.trimMat = FACTION.map(f => new THREE.MeshBasicMaterial({ color: f.color }))
  }

  _buildTracers () {
    const geo = new THREE.BufferGeometry()
    this.trPos = new Float32Array(MAX_TRACERS * 2 * 3)
    this.trCol = new Float32Array(MAX_TRACERS * 2 * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(this.trPos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(this.trCol, 3))
    this.tracerMesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false
    }))
    this.tracerMesh.frustumCulled = false
    this.group.add(this.tracerMesh)

    this.tracers = []
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracers.push({
        alive: false, faction: 0, ttl: 0,
        pos: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 4000, len: 150
      })
    }
    this.tracerCursor = 0
  }

  _buildBlasts () {
    this.blasts = []
    for (let i = 0; i < MAX_BLASTS; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.blastTex, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false
      })
      const sp = new THREE.Sprite(mat)
      sp.visible = false
      this.group.add(sp)
      this.blasts.push({ sprite: sp, mat, ttl: 0, life: 1, size: 1 })
    }
    this.blastCursor = 0
  }

  _makeFighter (faction) {
    const g = new THREE.Group()
    const body = this.bodyMat[faction]
    const trim = this.trimMat[faction]

    const hull = new THREE.Mesh(this.geo.hull, body)
    g.add(hull)

    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(this.geo.wing, body)
      wing.position.set(s * 12, s * -1.2, 6)
      wing.rotation.z = s * 0.42
      wing.rotation.y = s * 0.16
      g.add(wing)

      // 翼缘灯条：远距离时全靠它认出这是一架飞机
      const stripe = new THREE.Mesh(this.geo.stripe, trim)
      stripe.position.set(s * 15.5, s * -8.6, 6)
      stripe.rotation.z = s * 0.42
      stripe.rotation.y = s * 0.16
      g.add(stripe)

      const tip = new THREE.Mesh(this.geo.tip, trim)
      tip.position.set(s * 29, s * -8.5, 8)
      g.add(tip)
    }

    const fin = new THREE.Mesh(this.geo.fin, body)
    fin.position.set(0, 5.5, 12)
    fin.rotation.x = 0.18
    g.add(fin)

    const canopy = new THREE.Mesh(this.geo.canopy, trim)
    canopy.position.set(0, 1.6, -5)
    canopy.scale.set(1, 0.62, 1.7)
    g.add(canopy)

    const engineMat = new THREE.SpriteMaterial({
      map: this.engineTex, color: FACTION[faction].glow,
      transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false
    })
    const engine = new THREE.Sprite(engineMat)
    engine.position.set(0, 0, 17)
    engine.scale.setScalar(26)
    g.add(engine)

    return { group: g, engine, engineMat }
  }

  spawn (center, count = 2) {
    this.clear()
    this.center.copy(center)
    this.active = true
    this.leaving = false
    this.life = 0
    this.kills = 0
    this.lead = 0
    this.group.visible = true

    const up = new THREE.Vector3(0, 1, 0)
    for (let f = 0; f < 2; f++) {
      for (let i = 0; i < count; i++) {
        const { group, engineMat } = this._makeFighter(f)
        const side = i % 2 === 0 ? 1 : -1
        const pos = this.center.clone().add(new THREE.Vector3(
          (Math.random() - 0.5) * 900,
          (Math.random() - 0.5) * 420,
          (Math.random() - 0.5) * 900
        )).addScaledVector(new THREE.Vector3(1, 0, 0), f === 0 ? -420 : 420)
        group.position.copy(pos)

        // 朝对面一派的初始位置看
        const foeDir = new THREE.Vector3(0, 0, 0).sub(pos).normalize()
        group.quaternion.setFromRotationMatrix(
          new THREE.Matrix4().lookAt(pos, pos.clone().add(foeDir), up)
        )

        const fighter = {
          group,
          engineMat,
          faction: f,
          vel: foeDir.clone().multiplyScalar(900),
          hp: FIGHTER_HP,
          alive: true,
          fireCd: 0.4 + Math.random() * 1.4,
          burst: 0,
          hit: 0,
          speed: 900,
          evade: 0,
          seed: Math.random() * TAU
        }
        this.group.add(group)
        this.fighters.push(fighter)
      }
    }
  }

  clear () {
    for (const f of this.fighters) {
      this.group.remove(f.group)
      f.group.traverse(o => {
        if (o.isSprite && o.material) o.material.dispose()
      })
    }
    this.fighters.length = 0
    for (const t of this.tracers) t.alive = false
    for (const b of this.blasts) { b.ttl = 0; b.sprite.visible = false; b.mat.opacity = 0 }
    this.active = false
    this.leaving = false
    this.life = 0
    this.group.visible = false
  }

  _spawnTracer (from, dir, faction, speed) {
    const t = this.tracers[this.tracerCursor]
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS
    t.alive = true
    t.faction = faction
    t.ttl = 1.25
    t.pos.copy(from)
    t.dir.copy(dir).normalize()
    t.speed = speed
    t.len = 95 + speed * 0.007
  }

  _blast (pos, size = 160, life = 0.55) {
    const b = this.blasts[this.blastCursor]
    this.blastCursor = (this.blastCursor + 1) % MAX_BLASTS
    b.sprite.position.copy(pos)
    b.sprite.visible = true
    b.ttl = 0
    b.life = life
    b.size = size
    b.mat.opacity = 1
  }

  update (dt, playerPos, playerSpeed) {
    if (!this.active) return
    this.life += dt
    const up = new THREE.Vector3(0, 1, 0)
    const tmp = new THREE.Vector3()
    const aimQ = new THREE.Quaternion()
    const mat4 = new THREE.Matrix4()

    const speed = clamp(760 + playerSpeed * 0.85, 900, 3200)
    const leaving = this.leaving || this.life > this.duration

    // 是否只剩一派
    const aliveA = this.fighters.filter(f => f.alive && f.faction === 0).length
    const aliveB = this.fighters.filter(f => f.alive && f.faction === 1).length
    if (!leaving && (aliveA === 0 || aliveB === 0)) this.leaving = true

    for (const f of this.fighters) {
      if (!f.alive) continue
      const pos = f.group.position
      const fwd = tmp.set(0, 0, -1).applyQuaternion(f.group.quaternion).clone()

      let desired
      if (f.evade > 0) {
        f.evade -= dt
        desired = fwd.clone()   // 保持当前航向，只滚转脱离
        desired.applyAxisAngle(up, 0.9 * Math.sign(Math.sin(f.seed + this.life)))
      } else {
        // 最近敌机
        let best = null
        let bestD = Infinity
        for (const o of this.fighters) {
          if (!o.alive || o.faction === f.faction) continue
          const d = o.group.position.distanceToSquared(pos)
          if (d < bestD) { bestD = d; best = o }
        }
        if (best) {
          const toFoe = best.group.position.clone().sub(pos)
          const dist = toFoe.length()
          toFoe.normalize()
          // 追尾 / 迎头：进到 240 以内开始拉升规避，形成缠斗而不是对撞
          if (dist < 240) {
            f.evade = 1.1
            desired = toFoe.clone().addScaledVector(up, 0.5).normalize()
          } else {
            const lead = best.vel.clone().multiplyScalar(dist / 2600)
            desired = best.group.position.clone().add(lead).sub(pos).normalize()
            // 加一点盘旋，避免笔直对冲
            desired.applyAxisAngle(up, Math.sin(f.seed + this.life * 0.9) * 0.34)
          }
        } else {
          desired = fwd
        }
        // 玩家贴脸时闪避（不做伤害判定）
        const toPlayer = playerPos.clone().sub(pos)
        const pd = toPlayer.length()
        if (pd < 520) {
          desired = toPlayer.normalize().multiplyScalar(-1).addScaledVector(up, 0.35).normalize()
          f.evade = 0.9
        }
      }

      if (leaving) {
        desired = pos.clone().sub(this.center).normalize()
        f.speed = speed * 1.5
      } else {
        // 拴绳：别把战场拖散到几万单位外，玩家得看得见
        const fromCenter = pos.clone().sub(this.center)
        const cl = fromCenter.length()
        if (cl > 2000) {
          const pull = clamp((cl - 2000) / 1400, 0, 1)
          desired = desired.clone().lerp(fromCenter.normalize().multiplyScalar(-1), 0.35 + pull * 0.5).normalize()
        }
        f.speed = speed
      }

      // 转向速率限制
      mat4.lookAt(pos, pos.clone().add(desired), up)
      aimQ.setFromRotationMatrix(mat4)
      f.group.quaternion.rotateTowards(aimQ, dt * 1.55)

      const newFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(f.group.quaternion)
      f.vel.lerp(newFwd.clone().multiplyScalar(f.speed), 1 - Math.exp(-dt * 2.4))
      pos.addScaledVector(f.vel, dt)

      // 引擎亮度随推力呼吸
      f.engineMat.opacity = 0.55 + 0.35 * Math.abs(Math.sin(this.life * 6 + f.seed))
      if (f.hit > 0) {
        f.hit -= dt
        f.engineMat.color.setHex(f.hit > 0 ? 0xff7a4d : FACTION[f.faction].glow)
      }

      // 开火：对准敌机、在射程内
      if (!leaving) {
        f.fireCd -= dt
        let target = null
        let bestDot = 0.945
        for (const o of this.fighters) {
          if (!o.alive || o.faction === f.faction) continue
          const d = o.group.position.distanceTo(pos)
          if (d > 1900) continue
          const dir = o.group.position.clone().sub(pos).normalize()
          const dot = dir.dot(newFwd)
          if (dot > bestDot) { bestDot = dot; target = o }
        }
        if (target && f.fireCd <= 0) {
          f.fireCd = 0.16 + Math.random() * 0.14
          f.burst = 4
        }
        if (target && f.burst > 0 && f.fireCd > 0.02) {
          f.burst--
          const tracerSpeed = Math.max(3600, speed * 2.6)
          const muzzle = pos.clone().addScaledVector(newFwd, 22)
          const dist = target.group.position.distanceTo(muzzle)
          // 提前量：按曳光实际速度算，不再用固定 2600
          const lead = target.vel.clone().multiplyScalar(dist / tracerSpeed)
          const spread = new THREE.Vector3(
            (Math.random() - 0.5) * 0.022,
            (Math.random() - 0.5) * 0.022,
            (Math.random() - 0.5) * 0.022
          )
          const dir = target.group.position.clone().add(lead).sub(muzzle).normalize().add(spread)
          this._spawnTracer(muzzle, dir, f.faction, tracerSpeed)
          this._blast(muzzle, 15, 0.16)
          if (this.hooks.onFire) this.hooks.onFire(pos, f.faction)
        }
      }

      f.group.rotateZ(dt * 0.5 * Math.sin(f.seed + this.life * 0.7))
    }

    this._updateTracers(dt)
    this._updateBlasts(dt)
    this._writeTracers()

    // 撤离完毕
    if (this.leaving && this.life > this.duration + 2.6) this.clear()
  }

  _updateTracers (dt) {
    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const line = new THREE.Line3()
    const closest = new THREE.Vector3()

    for (const t of this.tracers) {
      if (!t.alive) continue
      a.copy(t.pos)
      t.pos.addScaledVector(t.dir, t.speed * dt)
      b.copy(t.pos)
      t.ttl -= dt
      if (t.ttl <= 0) { t.alive = false; continue }

      line.set(a, b)
      for (const f of this.fighters) {
        if (!f.alive || f.faction === t.faction) continue
        const d2 = line.closestPointToPoint(f.group.position, true, closest).distanceToSquared(f.group.position)
        if (d2 < 46 * 46) {
          f.hp -= TRACER_DMG
          f.hit = 0.16
          this._blast(closest, 70, 0.3)
          t.alive = false
          if (f.hp <= 0) {
            f.alive = false
            this.kills++
            this.lead += f.faction === 0 ? -1 : 1
            this._blast(f.group.position, 260, 0.5)
            f.group.visible = false
            if (this.hooks.onKill) this.hooks.onKill(f.group.position, f.faction)
          }
          break
        }
      }
    }
  }

  _updateBlasts (dt) {
    for (const b of this.blasts) {
      if (b.ttl >= b.life) continue
      b.ttl += dt
      const k = clamp(b.ttl / b.life, 0, 1)
      b.sprite.scale.setScalar(b.size * (0.35 + k * 1.5))
      b.mat.opacity = (1 - k) * (1 - k)
      if (k >= 1) { b.sprite.visible = false; b.mat.opacity = 0 }
    }
  }

  _writeTracers () {
    let i = 0
    for (const t of this.tracers) {
      if (!t.alive) {
        this.trPos[i * 6 + 0] = this.trPos[i * 6 + 3] = 0
        this.trPos[i * 6 + 1] = this.trPos[i * 6 + 4] = 0
        this.trPos[i * 6 + 2] = this.trPos[i * 6 + 5] = 0
        i++
        continue
      }
      const tail = t.pos.clone().addScaledVector(t.dir, -t.len)
      this.trPos[i * 6 + 0] = t.pos.x
      this.trPos[i * 6 + 1] = t.pos.y
      this.trPos[i * 6 + 2] = t.pos.z
      this.trPos[i * 6 + 3] = tail.x
      this.trPos[i * 6 + 4] = tail.y
      this.trPos[i * 6 + 5] = tail.z
      const c = FACTION[t.faction].color
      const r = ((c >> 16) & 255) / 255
      const g = ((c >> 8) & 255) / 255
      const bl = (c & 255) / 255
      const fade = clamp(t.ttl * 2.2, 0, 1)
      this.trCol[i * 6 + 0] = r * fade
      this.trCol[i * 6 + 1] = g * fade
      this.trCol[i * 6 + 2] = bl * fade
      this.trCol[i * 6 + 3] = r * fade * 0.15
      this.trCol[i * 6 + 4] = g * fade * 0.15
      this.trCol[i * 6 + 5] = bl * fade * 0.15
      i++
    }
    const geo = this.tracerMesh.geometry
    geo.attributes.position.needsUpdate = true
    geo.attributes.color.needsUpdate = true
  }

  snapshot (playerPos) {
    if (!this.active) return { active: false }
    const aliveA = this.fighters.filter(f => f.alive && f.faction === 0).length
    const aliveB = this.fighters.filter(f => f.alive && f.faction === 1).length
    return {
      active: true,
      distAU: this.center.distanceTo(playerPos) / AU,
      a: aliveA,
      b: aliveB,
      kills: this.kills,
      leaving: this.leaving || this.life > this.duration
    }
  }
}




