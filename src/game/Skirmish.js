import * as THREE from 'three'
import { AU, clamp, TAU } from './constants.js'

/**
 * 第三方空战：两派不明战机在随机坐标互射。
 *
 * 玩家默认是旁观者 —— 它们不主动瞄准玩家、不对玩家造成伤害，
 * 靠得太近时会被规避（jink）。但玩家可以主动开火（faction 2）：
 * 一旦开火，双方都会在若干秒内把玩家当成目标，于是空战从"看戏"变成"掺一脚"。
 * 击毁的敌机留下燃烧残骸与可回收的战利品舱，飞过去就能捡。
 */

const FACTION = [
  { key: 'amber', color: 0xffa354, glow: 0xffcf9a, name: '不明派系 A' },
  { key: 'cyan', color: 0x5fe0ff, glow: 0xbff2ff, name: '不明派系 B' }
]

const PLAYER_FACTION = 2
const TRACER_COLOR = [FACTION[0].color, FACTION[1].color, 0x9dffc4]

const FIGHTER_HP = 140
const TRACER_DMG = 6
const PLAYER_DMG = 16
const MAX_TRACERS = 128
const MAX_BLASTS = 40
const SALVAGE_TTL = 70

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
    this.playerKills = 0
    this.lead = 0    // 正数为 A 派占优
    this.playerAggro = 0   // 玩家开火后双方针对玩家的时间（秒）
    this.salvage = []      // 玩家击毁留下的回收舱
    this._playerPos = new THREE.Vector3()
    this._playerVel = new THREE.Vector3()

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
    this.salvageTex = glowTexture(255, 214, 138)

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
    this.tracerOnly = false
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracers.push({
        alive: false, faction: 0, ttl: 0, dmg: TRACER_DMG,
        pos: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 4000, len: 150
      })
    }
    this.tracerCursor = 0

    // 弹头光点：1px 的线在 1600px 画面上几乎看不见，加一颗发光弹头才读得出"在开火"
    this.trHeads = []
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.sparkTex, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false
      })
      const sp = new THREE.Sprite(mat)
      sp.visible = false
      this.group.add(sp)
      this.trHeads.push({ sprite: sp, mat })
    }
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
        const { group, engine, engineMat } = this._makeFighter(f)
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
          engine,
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
    for (let i = this.salvage.length - 1; i >= 0; i--) this._removeSalvage(i)
    for (const t of this.tracers) t.alive = false
    for (const h of this.trHeads) { h.sprite.visible = false; h.mat.opacity = 0 }
    for (const b of this.blasts) { b.ttl = 0; b.sprite.visible = false; b.mat.opacity = 0 }
    this.active = false
    this.leaving = false
    this.life = 0
    this.playerAggro = 0
    this.playerKills = 0
    this.group.visible = false
  }

  _spawnTracer (from, dir, faction, speed, dmg = TRACER_DMG) {
    const t = this.tracers[this.tracerCursor]
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS
    t.alive = true
    t.faction = faction
    t.dmg = dmg
    t.ttl = 1.25
    t.pos.copy(from)
    t.dir.copy(dir).normalize()
    t.speed = speed
    t.len = 95 + speed * 0.007
  }

  /** 玩家开火：玩家曳光独立一派，命中任何一方都算数 */
  playerFire (origin, dir, speed = 6200, dmg = PLAYER_DMG) {
    if (!this.active) return false
    this._spawnTracer(origin, dir, PLAYER_FACTION, speed, dmg)
    this._blast(origin, 30, 0.14)
    this.playerAggro = 16
    return true
  }

  /** 无论有没有交火都能打的一发炮火（陨石炮击用）：曳光会自己飞完再消失 */
  fireTracer (origin, dir, speed = 6200, dmg = 16) {
    this.group.visible = true
    this.tracerOnly = true
    this._spawnTracer(origin, dir, PLAYER_FACTION, speed, dmg)
    this._blast(origin, 26, 0.12)
    return true
  }

  /** 击毁残骸里掉出的回收舱：飞过去能捡燃料与结构件 */
  _dropSalvage (pos) {
    const mat = new THREE.SpriteMaterial({
      map: this.salvageTex, color: 0xffd27a, transparent: true,
      opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false
    })
    const sp = new THREE.Sprite(mat)
    sp.position.copy(pos)
    sp.scale.setScalar(44)
    this.group.add(sp)
    this.salvage.push({
      sprite: sp,
      mat,
      ttl: SALVAGE_TTL,
      seed: Math.random() * TAU,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 30,
        (Math.random() - 0.5) * 22,
        (Math.random() - 0.5) * 30
      )
    })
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

  update (dt, playerPos, playerSpeed, playerVel) {
    if (!this.active) {
      // 没有交火时也要推进玩家的炮火曳光（打陨石用），
      // 曳光飞完就把临时可见的空战组收起来
      if (this.tracerOnly) {
        if (playerPos) this._playerPos.copy(playerPos)
        this._updateTracers(dt, playerPos)
        this._writeTracers()
        if (!this.tracers.some(t => t.alive)) {
          this.tracerOnly = false
          this.group.visible = false
        }
      }
      return
    }
    this.life += dt
    if (playerPos) this._playerPos.copy(playerPos)
    if (playerVel) this._playerVel.copy(playerVel)
    if (this.playerAggro > 0) this.playerAggro = Math.max(0, this.playerAggro - dt)
    const up = new THREE.Vector3(0, 1, 0)
    const tmp = new THREE.Vector3()
    const aimQ = new THREE.Quaternion()
    const mat4 = new THREE.Matrix4()
    const aimTmp = new THREE.Vector3()

    const speed = clamp(760 + playerSpeed * 0.85, 900, 3200)
    const leaving = this.leaving || this.life > this.duration

    // 是否只剩一派
    const aliveA = this.fighters.filter(f => f.alive && f.faction === 0).length
    const aliveB = this.fighters.filter(f => f.alive && f.faction === 1).length
    if (!leaving && (aliveA === 0 || aliveB === 0)) this.leaving = true

    for (const f of this.fighters) {
      if (!f.alive) {
        // 残骸：带着余速慢慢翻滚、缩小、熄灭，比直接隐藏真实得多
        if (f.wreck > 0) {
          f.wreck -= dt
          f.group.position.addScaledVector(f.vel, dt * 0.32)
          f.vel.multiplyScalar(1 - dt * 0.22)
          f.group.rotateZ(dt * 0.9)
          f.group.rotateX(dt * 0.45)
          const k = clamp(f.wreck / 2.6, 0, 1)
          f.group.scale.setScalar(0.55 + 0.45 * k)
          if (f.wreck <= 0) f.group.visible = false
        }
        continue
      }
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
        // 玩家开过火（playerAggro>0）→ 双方都会把炮口转向玩家。
        // 没开火时这里永远不成立，玩家可以在地看着，这是世界观里的"旁观者"。
        if (!target && this.playerAggro > 0 && playerPos) {
          const pd = playerPos.distanceTo(pos)
          if (pd < 3200) {
            const dir = aimTmp.copy(playerPos).sub(pos).normalize()
            const dot = dir.dot(newFwd)
            if (dot > 0.93) {
              bestDot = dot
              target = { group: { position: playerPos }, vel: this._playerVel, isPlayer: true }
            }
          }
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

    this._updateTracers(dt, playerPos)
    this._updateBlasts(dt)
    this._updateSalvage(dt, playerPos)
    this._writeTracers()

    // 撤离完毕
    if (this.leaving && this.life > this.duration + 2.6) this.clear()
  }

  _updateTracers (dt, playerPos) {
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
      let consumed = false
      for (const f of this.fighters) {
        if (!f.alive || f.faction === t.faction) continue
        const d2 = line.closestPointToPoint(f.group.position, true, closest).distanceToSquared(f.group.position)
        if (d2 < 46 * 46) {
          f.hp -= t.dmg || TRACER_DMG
          f.hit = 0.16
          this._blast(closest, 70, 0.3)
          t.alive = false
          consumed = true
          if (f.hp <= 0) {
            f.alive = false
            f.wreck = 7 + Math.random() * 4
            f.engine.visible = false
            f.engineMat.opacity = 0
            this.kills++
            const byPlayer = t.faction === PLAYER_FACTION
            if (byPlayer) {
              this.playerKills++
              this._dropSalvage(f.group.position)
            }
            this.lead += f.faction === 0 ? -1 : 1
            this._blast(f.group.position, 300, 0.6)
            if (this.hooks.onKill) this.hooks.onKill(f.group.position, f.faction, byPlayer)
          }
          break
        }
      }

      // 玩家被击中：只有被激怒（playerAggro>0）时敌机才会瞄玩家，
      // 但流弹一样算数——所以在交火区里横穿是有代价的。
      if (!consumed && playerPos && t.faction !== PLAYER_FACTION && this.playerAggro > 0) {
        const d2 = line.closestPointToPoint(playerPos, true, closest).distanceToSquared(playerPos)
        if (d2 < 30 * 30) {
          t.alive = false
          this._blast(closest, 58, 0.26)
          if (this.hooks.onPlayerHit) this.hooks.onPlayerHit(t.dmg || TRACER_DMG)
        }
      }
    }
  }

  _updateSalvage (dt, playerPos) {
    for (let i = this.salvage.length - 1; i >= 0; i--) {
      const s = this.salvage[i]
      s.ttl -= dt
      s.sprite.position.addScaledVector(s.vel, dt)
      const pulse = 1 + Math.sin(this.life * 3.4 + s.seed) * 0.18
      s.sprite.scale.setScalar(42 * pulse)
      s.mat.opacity = s.ttl < 8 ? clamp(s.ttl / 8, 0, 1) * 0.95 : 0.95
      if (playerPos && s.sprite.position.distanceTo(playerPos) < 230) {
        this._blast(s.sprite.position, 90, 0.4)
        this._removeSalvage(i)
        if (this.hooks.onSalvage) this.hooks.onSalvage(s.sprite.position.clone())
        continue
      }
      if (s.ttl <= 0) this._removeSalvage(i)
    }
  }

  _removeSalvage (i) {
    const s = this.salvage[i]
    this.group.remove(s.sprite)
    s.mat.dispose()
    this.salvage.splice(i, 1)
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
        const dead = this.trHeads[i]
        if (dead) { dead.sprite.visible = false; dead.mat.opacity = 0 }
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
      const c = TRACER_COLOR[t.faction] || 0xffffff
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

      const head = this.trHeads[i]
      if (head) {
        head.sprite.visible = true
        head.sprite.position.copy(t.pos)
        head.mat.color.setHex(c)
        head.mat.opacity = 0.35 + fade * 0.6
        head.sprite.scale.setScalar(24 * (0.7 + fade * 0.5))
      }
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
      playerKills: this.playerKills,
      aggro: this.playerAggro > 0,
      salvage: this.salvage.length,
      leaving: this.leaving || this.life > this.duration
    }
  }
}




