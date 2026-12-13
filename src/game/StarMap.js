import * as THREE from 'three'
import {
  GALAXY_RADIUS, WARP_RANGE, LY, AU, clamp, TAU
} from './constants.js'

const SUN_POS = new THREE.Vector3(0, 0, 0)

/**
 * 三维星图（No Man's Sky 式）。
 *
 * 与右下角那张 2D 小地图不同，这里是独立的 Scene + Camera，
 * 打开时由主循环直接渲染，不经过后期 Bloom（点云本身是加性混合，已经很亮）。
 *
 * 交互：
 *   · 左键拖动 = 绕着飞船转视角，滚轮 = 拉近拉远（5e9 ~ 6e13 u，能一路推进到太阳系）
 *   · 鼠标悬停 = 选中准星附近的恒星/行星，单击 = 确认选中
 *   · 空格 / 回车 = 对选中目标跃迁（行星 → 近地轨道，恒星 → 1.35 AU 处）
 */
export class StarMap {
  constructor (renderer, galaxy, solarSystem) {
    this.renderer = renderer
    this.galaxy = galaxy
    this.solarSystem = solarSystem

    this.open = false
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x02040a)
    this.camera = new THREE.PerspectiveCamera(55, 1, 1e6, 6e14)

    this.yaw = 0.6
    this.pitch = 0.55
    this.dist = 3.2e13
    this.distTarget = 3.2e13
    this.focus = new THREE.Vector3()

    this.hover = null
    this.selected = null
    this.cursor = { x: 0, y: 0 }
    this._t = 0
    this._tmp = new THREE.Vector3()
    this._tmp2 = new THREE.Vector3()
    this._proj = new THREE.Vector3()
    this._fwd = new THREE.Vector3()
    this._starTargets = null
    this._starCount = -1

    this.build()
  }

  // ── 构建 ──────────────────────────────────────────────────────────────
  build () {
    const g = this.galaxy

    // 银河盘点云：直接复用主场景的几何体，不复制顶点
    const diskMat = new THREE.PointsMaterial({
      size: 1.55,
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: false
    })
    if (g.disk) {
      this.disk = new THREE.Points(g.disk.geometry, diskMat)
      this.disk.frustumCulled = false
      this.scene.add(this.disk)
    }

    // 真实星表（Hipparcos）点云：星表是异步加载的，
    // 构造星图时大概率还没到货 —— 这里留成懒挂载，到了就补上
    this.ensureRealCloud()

    // 银道面网格：三圈同心圆 + 12 条辐条，给尺度一个参照
    const grid = new THREE.Group()
    const gm = new THREE.LineBasicMaterial({ color: 0x3f7fa8, transparent: true, opacity: 0.10 })
    for (const f of [0.25, 0.5, 0.75, 1.0]) {
      const r = GALAXY_RADIUS * f
      const pts = []
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * TAU
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r))
      }
      grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gm))
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU
      const pts = [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.cos(a) * GALAXY_RADIUS, 0, Math.sin(a) * GALAXY_RADIUS)
      ]
      grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gm))
    }
    this.grid = grid
    this.scene.add(grid)

    // 注意：这里不要再叠一张「银心大光斑」。实测 1e13 尺度的超大盘面精灵
    // 和点云叠在一起会在盘面上啃出两块三角暗区（加性混合在巨大 quad 边缘失真），
    // 盘面本身就够亮，留着反而脏。

    // 具名恒星：每颗一个加性光斑精灵，尺寸每帧按相机距离归一化（屏幕上恒定大小）
    const glow = g.stars && g.stars[0] ? g.stars[0].sprite.material.map : null
    this.starSprites = new Map()
    if (glow) {
      for (const s of g.stars) {
        const mat = new THREE.SpriteMaterial({
          map: glow,
          color: s.color,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.95
        })
        const sp = new THREE.Sprite(mat)
        sp.position.copy(s.pos)
        sp.userData.star = s
        this.scene.add(sp)
        this.starSprites.set(s.id, sp)
      }
    }

    // 太阳（幻象）：一个空心红环，和恒星区分开
    this.sun = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0xffb066, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0.9
    }))
    this.sun.position.set(0, 0, 0)
    this.scene.add(this.sun)

    // 飞船
    this.shipMarker = new THREE.Group()
    const shipSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0x7dffb0, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 1
    }))
    this.shipMarker.add(shipSprite)
    this.shipSprite = shipSprite
    this.scene.add(this.shipMarker)

    // 跃迁半径球（淡到几乎看不见的一层壳）
    this.rangeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(WARP_RANGE, 24, 16),
      new THREE.MeshBasicMaterial({
        color: 0x4aa6ff, wireframe: true, transparent: true, opacity: 0.035, depthWrite: false
      })
    )
    this.scene.add(this.rangeSphere)

    // 选中环
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1.0, 48),
      new THREE.MeshBasicMaterial({
        color: 0x6fe3ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false
      })
    )
    this.ring.visible = false
    this.scene.add(this.ring)

    // 锁定线
    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
    this.line = new THREE.Line(lineGeo, new THREE.LineDashedMaterial({
      color: 0x6fe3ff, transparent: true, opacity: 0.55, dashSize: 6e10, gapSize: 4e10
    }))
    this.line.frustumCulled = false
    this.line.visible = false
    this.scene.add(this.line)

    // 太阳系行星（拉近后才显示）
    this.planetSprites = new Map()
    this.planetRings = []
    const ringMat = new THREE.LineBasicMaterial({
      color: 0x5f86b8, transparent: true, opacity: 0.0, depthWrite: false
    })
    for (const b of (this.solarSystem ? this.solarSystem.bodies : [])) {
      const mat = new THREE.SpriteMaterial({
        map: glow, color: b.data.ring ? 0xd9c9a3 : 0x9fd8ff, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, opacity: 0.0
      })
      const sp = new THREE.Sprite(mat)
      sp.userData.body = b
      this.scene.add(sp)
      this.planetSprites.set(b.data.id, sp)

      // 轨道环：太阳系放大视图里没有环，就只剩一坨点
      const pts = []
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * TAU
        pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)))
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts)
      const ring = new THREE.LineLoop(geo, ringMat.clone())
      ring.visible = false
      this.scene.add(ring)
      this.planetRings.push({ body: b, line: ring })
    }
  }

  /**
   * 行星在星图里的位置。
   * 真实比例下太阳系只有 30 AU，放进整张银河图就是一团重合的点；
   * 所以拉近到太阳系尺度后，按 r^0.55 做径向夸张（水星 1.4%、海王星 8.5% 视距），
   * 方向和真实一致、顺序一致，只是"看得见"了 —— 星图本来就是示意图。
   */
  planetDisp (b, out) {
    const real = b.holder.position
    if (this.dist >= 1.2e12) return out.copy(real)
    const rAU = real.length() / AU
    const k = Math.pow(Math.max(rAU, 0.02), 0.55)
    const rDisp = this.dist * 0.30 * (k / 6.6)
    if (real.lengthSq() < 1e-6) return out.set(rDisp, 0, 0)
    return out.copy(real).normalize().multiplyScalar(rDisp)
  }

  // ── 开关 ──────────────────────────────────────────────────────────────
  setOpen (v) {
    this.open = v
    if (v) {
      this.hover = null
      this.selected = null
      this.dist = 3.2e13
      this.distTarget = 3.2e13
      this.yaw = 0.6
      this.pitch = 0.5
    }
  }

  resize (w, h) {
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }

  orbit (dx, dy) {
    this.yaw -= dx * 0.005
    this.pitch = clamp(this.pitch + dy * 0.004, -1.35, 1.35)
  }

  zoom (deltaY) {
    this.distTarget = clamp(this.distTarget * Math.exp(deltaY * 0.0011), 4e9, 1.2e14)
  }

  // ── 目标表 ────────────────────────────────────────────────────────────
  /**
   * 星池：22 颗具名恒星 + 星表里全部 Hipparcos 星（加载后约 1 万颗）。
   * 这是一张静态表，只在星表加载完成时重建一次 —— 1 万条目标不能每帧 new。
   */
  starTargets () {
    const src = this.galaxy.allStars ? this.galaxy.allStars() : this.galaxy.stars
    if (this._starTargets && this._starCount === src.length) return this._starTargets
    const out = new Array(src.length + 1)
    for (let i = 0; i < src.length; i++) {
      const s = src[i]
      out[i] = {
        kind: 'star', id: s.id, name: s.name, pos: s.pos, color: s.color,
        ly: s.ly, hip: s.hip, radius: s.radius, mag: s.mag, bv: s.bv,
        named: !s.real
      }
    }
    out[src.length] = {
      kind: 'sun', id: 'sun', name: '太阳（幻象）',
      pos: SUN_POS, color: 0xffb066, ly: 0, hip: 0
    }
    this._starTargets = out
    this._starCount = src.length
    return out
  }

  /** 星表异步加载完成 → 丢掉缓存的星池 */
  invalidateStars () {
    this._starTargets = null
    this._starCount = -1
  }

  targets () {
    const out = this.starTargets().slice()
    if (this.solarSystem) {
      for (const b of this.solarSystem.bodies) {
        out.push({
          kind: 'planet',
          id: 'solar:' + b.data.id,
          name: b.data.name,
          pos: this.planetDisp(b, new THREE.Vector3()),
          realPos: b.holder.position,
          color: 0x9fd8ff,
          radius: b.radius,
          body: b,
          ly: b.holder.position.length() / LY
        })
      }
    }
    return out
  }

  /**
   * 星表星点云懒挂载：星表异步到货后，星图里也要能看到这 1 万颗星，
   * 否则玩家只能在星图上看到程序化的银河盘，"全部星球"就无从选中。
   */
  ensureRealCloud () {
    if (this.real) return
    const rs = this.galaxy.realStars
    if (!rs || !rs.points) return
    const mat = new THREE.PointsMaterial({
      size: 1.5,
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: false
    })
    this.real = new THREE.Points(rs.points.geometry, mat)
    this.real.frustumCulled = false
    this.real.renderOrder = 2
    this.scene.add(this.real)
  }

  // 鼠标位置（NDC）命中测试：屏幕上 30px 内最近的目标
  pickAt (ndcX, ndcY) {
    const cam = this.camera
    const w = this.renderer.domElement.clientWidth || 1
    const h = this.renderer.domElement.clientHeight || 1
    const px = (ndcX * 0.5 + 0.5) * w
    const py = (-ndcY * 0.5 + 0.5) * h
    const camPos = cam.position
    // 相机朝向：先把背面的星整批剔掉，1 万颗逐点投影也不至于卡
    const fwd = this._fwd.subVectors(this.focus, camPos).normalize()
    let best = null
    let bestD = 32 * 32

    const test = (t) => {
      const dx0 = t.pos.x - camPos.x
      const dy0 = t.pos.y - camPos.y
      const dz0 = t.pos.z - camPos.z
      if (dx0 * fwd.x + dy0 * fwd.y + dz0 * fwd.z <= 0) return
      this._proj.copy(t.pos).project(cam)
      if (this._proj.z > 1 || this._proj.z < -1) return
      const sx = (this._proj.x * 0.5 + 0.5) * w
      const sy = (-this._proj.y * 0.5 + 0.5) * h
      const dx = sx - px
      const dy = sy - py
      const d = dx * dx + dy * dy
      if (d < bestD) { bestD = d; best = t }
    }

    const stars = this.starTargets()
    for (let i = 0; i < stars.length; i++) test(stars[i])
    if (this.solarSystem) {
      for (const b of this.solarSystem.bodies) {
        test({
          kind: 'planet', id: 'solar:' + b.data.id, name: b.data.name,
          pos: this.planetDisp(b, this._tmp2), realPos: b.holder.position,
          color: 0x9fd8ff, radius: b.radius, body: b,
          ly: b.holder.position.length() / LY
        })
      }
    }
    return best
  }

  // 屏幕投影（HUD 标签用）：按相机距离由近到远，带最小间距做去重叠
  projectLabels (max = 7) {
    const out = []
    const w = this.renderer.domElement.clientWidth || 1
    const h = this.renderer.domElement.clientHeight || 1
    const camPos = this.camera.position
    const cand = []
    const push = (name, pos, ly, sub) => {
      this._proj.copy(pos).project(this.camera)
      if (this._proj.z > 1) return
      const x = (this._proj.x * 0.5 + 0.5) * 100
      const y = (-this._proj.y * 0.5 + 0.5) * 100
      if (x < 2 || x > 98 || y < 6 || y > 94) return
      cand.push({ name, x, y, ly, sub, d: camPos.distanceTo(pos) })
    }
    for (const s of this.galaxy.stars) push(s.name, s.pos, s.ly)
    // 拉近到太阳系尺度时，把行星名也标出来（否则一堆点看不出哪颗是地球）
    if (this.dist < 4e12 && this.solarSystem) {
      for (const b of this.solarSystem.bodies) {
        const au = b.holder.position.length() / AU
        push(b.data.name, this.planetDisp(b, this._tmp2), 0,
          au < 0.01 ? (au * 149.6).toFixed(0) + ' 万公里' : au.toFixed(2) + ' AU')
      }
    }
    cand.sort((a, b) => a.d - b.d)
    for (const c of cand) {
      // 屏幕上太近的标签会糊成一团，只留最近的那颗
      if (out.some(o => Math.abs(o.x - c.x) < 9 && Math.abs(o.y - c.y) < 5.5)) continue
      out.push(c)
      if (out.length >= max) break
    }
    return out
  }

  // ── 每帧 ──────────────────────────────────────────────────────────────
  update (dt, shipPos) {
    this._t += dt
    this.ensureRealCloud()
    this.focus.copy(shipPos)
    this.dist += (this.distTarget - this.dist) * (1 - Math.exp(-dt * 8))

    const cp = Math.cos(this.pitch)
    this.camera.position.set(
      shipPos.x + Math.cos(this.yaw) * cp * this.dist,
      shipPos.y + Math.sin(this.pitch) * this.dist,
      shipPos.z + Math.sin(this.yaw) * cp * this.dist
    )
    this.camera.lookAt(shipPos)
    this.camera.updateMatrixWorld()

    // 所有精灵按相机距离缩放 → 屏幕上恒定像素大小
    const camDist = this.dist
    const sScale = camDist * 0.016
    for (const sp of this.starSprites.values()) {
      sp.scale.setScalar(sScale * 1.25)
      const s = sp.userData.star
      sp.material.opacity = this.galaxy.visited.has(s.id) ? 0.55 : 0.95
    }
    this.sun.scale.setScalar(sScale * (this.dist < 1.2e12 ? 3.4 : 1.6))
    this.shipMarker.position.copy(shipPos)
    this.shipSprite.scale.setScalar(sScale * 0.9)

    // 行星：只有拉近到能看清太阳系时才点亮
    const localK = clamp((1.2e13 - this.dist) / 8e12, 0, 1)
    for (const [id, sp] of this.planetSprites) {
      const b = sp.userData.body
      this.planetDisp(b, this._tmp2)
      sp.position.copy(this._tmp2)
      sp.scale.setScalar(camDist * (this.dist < 1.2e12 ? 0.03 : 0.018))
      const au = b.holder.position.length() / AU
      const near = b.holder.position.distanceTo(shipPos) < 6 * AU
      sp.material.opacity = localK * (near ? 0.95 : (au < 2 ? 0.55 : 0.35))
    }
    // 轨道环：只在夸张视图里出现，半径跟着 r^0.55 走
    const ringK = clamp((1.2e12 - this.dist) / 5e11, 0, 1)
    for (const { body, line } of this.planetRings) {
      const r = this.planetDisp(body, this._tmp2).length()
      line.visible = ringK > 0.01 && r > 1e-6
      if (line.visible) {
        line.scale.setScalar(r)
        line.material.opacity = ringK * 0.22
      }
    }
    if (this.grid) this.grid.visible = this.dist > 1.2e12

    // 真实星表只有本地泡里的一万颗（最远约 500 ly）。拉到银河尺度时它会糊成
    // 一个白球，把程序化银河的螺旋臂整个盖住 —— 所以按视距淡出：
    // 近处（几百光年内，也是真正能跃迁到的范围）交给真实星，
    // 远处交回银河盘，两种视角各自看得清。
    if (this.real) {
      const k = clamp((6.5e12 - this.dist) / 4.5e12, 0, 1)
      this.real.visible = k > 0.02
      this.real.material.opacity = 0.10 + 0.52 * k
    }
    this.rangeSphere.position.copy(shipPos)
    // 线框球只在相机站在它外面时才有意义：钻进去以后是一屋子三角线
    this.rangeSphere.visible = this.dist > WARP_RANGE * 1.5

    // 选中环 + 锁定线
    const sel = this.selected || this.hover
    if (sel) {
      this.ring.visible = true
      this.ring.position.copy(sel.pos)
      this.ring.scale.setScalar(camDist * 0.026)
      this.ring.lookAt(this.camera.position)
      this.ring.material.opacity = 0.55 + 0.35 * Math.sin(this._t * 4)

      const arr = this.line.geometry.attributes.position.array
      arr[0] = shipPos.x; arr[1] = shipPos.y; arr[2] = shipPos.z
      arr[3] = sel.pos.x; arr[4] = sel.pos.y; arr[5] = sel.pos.z
      this.line.geometry.attributes.position.needsUpdate = true
      this.line.geometry.computeBoundingSphere()
      this.line.computeLineDistances()
      this.line.visible = true
    } else {
      this.ring.visible = false
      this.line.visible = false
    }
  }
}
