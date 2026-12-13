import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'

import {
  AU, SUN_RADIUS, TIME_SCALE, TAU, clamp, lerp, KM_PER_AU,
  PHANTOM_START_DIST, PHANTOM_MIN_DIST, PHANTOM_TOUCH_DIST, BEACON_DIST,
  CRUISE_MAX_SPEED, LY, GALAXY_RADIUS, MAX_FUEL,
  WARP_CHARGE_TIME, WARP_TRANSIT, WARP_COOLDOWN, WARP_RANGE, WARP_FUEL_COST, WARP_ARRIVE, WARP_CONE
} from './constants.js'
import { Sun } from './Sun.js'
import { SolarActivity } from './SolarActivity.js'
import { SolarSystem } from './SolarSystem.js'
import { Atmosphere } from './Atmosphere.js'
import { PlanetTerrain } from './PlanetTerrain.js'
import { BlackHole } from './BlackHole.js'
import { Ship } from './Ship.js'
import { RelayStation, STATION_DISTANCE } from './RelayStation.js'
import { createStarfield } from './Starfield.js'
import { Galaxy } from './Galaxy.js'
import { WarpFX } from './WarpFX.js'
import { Skirmish } from './Skirmish.js'
import { AsteroidField } from './AsteroidField.js'
import { GpuProfile } from './GpuProfile.js'
import { DustFlow } from './DustFlow.js'
import { NebulaField } from './NebulaField.js'
import { sectorAt } from './sector.js'
import { StarSystems } from './StarSystems.js'
import { SpatialIndex, SCAN_PRESETS } from './SpatialIndex.js'
import { StarMap } from './StarMap.js'
import { Mission } from './Mission.js'
import { AudioFX } from './AudioFX.js'
import { UNITS_PER_KM } from './constants.js'
import { worldToLy } from './sky.js'

const KM_PER_UNIT = 1 / UNITS_PER_KM          // 每世界单位对应的公里数
const KM_PER_UNIT_GAME = KM_PER_UNIT / TIME_SCALE // 时间加速后的等效公里/秒
const ROLL_AXIS = new THREE.Vector3(0, 0, 1)  // 机身横滚轴（机头朝 -Z）

export class Game {
  constructor (canvas, state, hooks) {
    this.canvas = canvas
    this.state = state
    this.state.ore = 0
    this.hooks = hooks || {}
    this.paused = false
    this.running = false
    this.elapsed = 0
    this.days = 0
    this.shakeAmt = 0
    this.locked = false
    this.waypoints = []
    this.wpId = 0
    this.alertId = 0
    this.nextMapUpdate = 0
    this.mapMode = 'local'
    this.warp = {
      phase: 'idle',   // idle | charge | transit
      charge: 0,
      t: 0,
      cooldown: 0,
      target: null,
      teleported: false,
      needsRelease: false
    }
    // 设定航向：锁定一颗恒星后飞船自动对准，空格跃迁直飞该星（H 键 / 星图点选）
    this.heading = null
    this.headingLockT = 0
    this.headingHold = false

    // 武器：锁定机头前方最近的目标，左键（或 L）开火。弹道不设弹量，只发热。
    this.weapon = { cd: 0, shots: 0, heat: 0, target: null, locked: false, dist: 0, fired: false, rock: null }
    this.hitCd = 0          // 撞击 / 中弹提示的节流
    this.dmgCd = 0          // 中弹无敌帧
    this.salvageCount = 0
    // 开发者模式（G 键）：无限推进 / 无限燃料 / 免伤 / 跃迁免费
    this.dev = false

    this.setupRenderer()
    this.setupScene()
    this.setupInput()
    this.setupPost()

    this.audio = new AudioFX()
    this.resetShip()
    this.mission = new Mission(this)

    this.clock = new THREE.Clock()
  }

  // ── 渲染 ──────────────────────────────────────────────────────────────
  setupRenderer () {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    // 硬件 GPU 探测 + 动态分辨率：软件渲染（SwiftShader/llvmpipe）会被点名
    this.gpu = new GpuProfile(this.canvas)
    this.gpu.onChange = (ratio) => this.renderer.setPixelRatio(ratio)
    this.renderer.setPixelRatio(this.gpu.ratio)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.resize()
    window.addEventListener('resize', this.resize)
  }

  resize = () => {
    const w = window.innerWidth
    const h = window.innerHeight
    this.renderer.setSize(w, h, false)
    if (this.camera) {
      this.camera.aspect = w / h
      this.camera.updateProjectionMatrix()
    }
    if (this.composer) this.composer.setSize(w, h)
    if (this.starMap) this.starMap.resize(w, h)
  }

  setupScene () {
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x01020a)

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 3e12)
    this.camera.position.set(0, 40, 200)

    // 微弱环境光，保证暗面细节可读
    this.scene.add(new THREE.AmbientLight(0x33506b, 0.85))
    const fill = new THREE.DirectionalLight(0x8fb6d0, 0.4)
    fill.position.set(1, 0.6, 0.4)
    this.scene.add(fill)

    // 随摄影机移动的补光，避免飞船在背光面完全看不见
    this.fillLight = new THREE.DirectionalLight(0xa8cbe4, 1.25)
    this.scene.add(this.fillLight)
    this.scene.add(this.fillLight.target)

    this.starfield = createStarfield(this.scene)
    this.dust = new DustFlow(this.scene)
    this.nebula = new NebulaField(this.scene)
    this.galaxy = new Galaxy(this.scene)
    this.asteroids = new AsteroidField(this.scene, this.galaxy.stars)
    this.starSystems = new StarSystems(this.scene, this.galaxy.stars)
    // 星表整表接入：10000 颗 Hipparcos 星都能在星图里选中、跃迁、按需生成行星系
    this.galaxy.onStarsReady = (list) => {
      this.starSystems.setPool(list)
      if (this.starMap) this.starMap.invalidateStars()
      // 星表到货 = 天体数量从 22 星系涨到 1 万，空间库要按新编目重建
      this.initSpatial(true)
    }
    if (this.galaxy.all) this.starSystems.setPool(this.galaxy.all)
    this.mining = { progress: 0, id: null, holding: false }
    this.state.ore = this.state.ore || 0

    this.sun = new Sun(this.scene)
    this.sun.setCamera(this.camera)
    this.solarSystem = new SolarSystem(this.scene)
    // 银河系中心 · 人马座 A*：放在银道面里、银河盘半径 37% 处
    this.blackHole = new BlackHole(this.scene, {
      position: new THREE.Vector3(0.56, 0.05, -0.83).normalize().multiplyScalar(0.37 * GALAXY_RADIUS),
      rs: 2.5e10,
      tilt: 0.42
    })
    this.atmosphere = new Atmosphere(this.scene, this.camera)
    // 行星地表层：地形补丁 / 植被 / 天空穹顶，只有贴近岩质行星时才出现
    this.terrain = new PlanetTerrain(this.scene)
    // 三维星图（M）：独立场景，打开时由主循环直接渲染
    this.starMap = new StarMap(this.renderer, this.galaxy, this.solarSystem)
    this.starMap.resize(window.innerWidth, window.innerHeight)
    // 机头准星锁定的目标（星图 / 行星近地轨道跃迁用）
    this.aimLock = null

    this.activity = new SolarActivity(this.scene, this.sun, {
      onFlare: (f) => {
        const d = f.pos.distanceTo(this.ship ? this.ship.position : new THREE.Vector3())
        this.state.lastFlare = { cls: f.cls, power: f.power, distAU: d / AU }
        if (d < 320) {
          this.flash(Math.min(1, f.power * 0.75))
          this.shake(0.4 + f.power * 0.5, 1.2)
        }
        this.audio.blip(220 * (1 + f.power), 0.5, 'sine', 0.05)
      },
      onCME: (c) => {
        this.state.cmeActive = true
      }
    })

    this.ship = new Ship(this.scene, this.renderer)
    this.warpFX = new WarpFX(this.scene)
    this.skirmish = new Skirmish(this.scene, {
      onFire: (pos) => {
        if (pos.distanceTo(this.ship.position) < 60000) this.audio.blip(320 + Math.random() * 260, 0.05, 'square', 0.022)
      },
      onKill: (pos, faction, byPlayer) => {
        const d = pos.distanceTo(this.ship.position)
        if (d < 4200) {
          this.audio.blip(86, 0.5, 'sine', 0.05)
          this.shake(d < 900 ? 0.5 : 0.12, 0.7)
        }
        this.state.skirmishKills = this.skirmish.kills
        if (byPlayer) this.alert('击毁敌机 — 残骸里掉了个回收舱，飞过去捡', 'info')
      },
      // 中弹：结构受损但不会直接判死，留出逃跑的余地
      onPlayerHit: (dmg) => {
        const s = this.ship
        if (!s.alive) return
        if (s.dev) {
          this.shake(0.16, 0.25)
          this.flash(0.08)
          return
        }
        // 0.22s 命中无敌帧：一轮连射只吃一两发，否则四机围殴两秒就完
        if (this.dmgCd > 0) return
        this.dmgCd = 0.22
        s.hull = Math.max(0, s.hull - dmg * 0.62)
        this.shake(0.45, 0.5)
        this.flash(0.16)
        if (this.hitCd <= 0) {
          this.hitCd = 1.4
          this.audio.alarm()
          this.alert(`中弹 — 结构 ${Math.round(s.hull)}%（脱离交火或还击）`, 'danger')
        }
        if (s.hull <= 0) s.hull = 1
      },
      onSalvage: () => {
        const s = this.ship
        this.salvageCount++
        s.fuel = Math.min(MAX_FUEL, s.fuel + 12)
        s.hull = Math.min(100, s.hull + 5)
        this.audio.confirm()
        this.alert(`回收残骸：推进剂 +12% · 结构 +5%（累计 ${this.salvageCount}）`, 'info')
      }
    })
    this.skirmishTimer = 26 + Math.random() * 26

    const az = 0.55
    this.stationPos = new THREE.Vector3(
      Math.cos(az) * BEACON_DIST, 60, Math.sin(az) * BEACON_DIST
    )
    this.station = new RelayStation(this.scene, this.stationPos)

    this.state.stationPos = { x: this.stationPos.x, y: this.stationPos.y, z: this.stationPos.z }

    // 银河天体的空间向量库：全银河编目（1 万星系 + 行星 / 卫星 / 黑洞 / 星云）
    this.spatial = new SpatialIndex()
    this.spatialView = null
    this.spatialInit = false
    this._spatialBusy = false
    this.nextSpatialUpdate = 0
    // 星表是异步到的：先给 4 秒，期间没到货就按当前星池（22 颗具名恒星）先编目，
    // 等 onStarsReady 再按 1 万颗重建一次。
    this._spatialTimer = setTimeout(() => this.initSpatial(), 4000)
  }

  /**
   * 编目 + 入库（异步，不挡启动）。
   * 服务端是 Vite 中间件里的 LanceDB；构建产物里没有它，会自动降级为内存检索。
   */
  async initSpatial (force = false) {
    if (!this.solarSystem || !this.spatial) {
      // 构造还没走完（星表极快到货时会出现），下一拍再来
      setTimeout(() => this.initSpatial(force), 200)
      return
    }
    if (this.spatialInit && !force) return
    if (this._spatialBuilding) {
      // 重建请求撞上正在进行的编目：记一笔，等这一轮结束再补一次（星表随时可能到货）
      if (force) this._spatialPending = true
      return
    }
    if (this._spatialTimer) { clearTimeout(this._spatialTimer); this._spatialTimer = null }
    // 星表（hiparcos.json）是异步拉取的：只有 NAMED 那二十来颗时建库，
    // 会把十万行的库覆盖成"22 星系 / 213 天体"，之后所有查询都错。
    // 等到全量星池到货再编目，最多等 30 秒。
    if (this.galaxy.allStars().length < 1000) {
      this._spatialWait = (this._spatialWait || 0) + 1
      if (this._spatialWait < 60) {
        setTimeout(() => this.initSpatial(force), 500)
        return
      }
    }
    this._spatialWait = 0
    this.spatialInit = true
    this._spatialBuilding = true
    try {
      const res = await this.spatial.ensureCatalog(this.galaxy, this.starSystems, {
        solarSystem: this.solarSystem,
        blackHole: this.blackHole,
        nebula: this.nebula,
        stationPos: this.stationPos
      })
      this.state.spatialReady = true
      const c = this.spatial.counts
      const tag = this.spatial.mode === 'lancedb'
        ? `LanceDB 就绪 · 星系 ${c.systems.toLocaleString()} · 天体 ${c.bodies.toLocaleString()}`
        : `空间索引离线（${this.spatial.error}）· 内存检索 ${c.bodies.toLocaleString()} 天体`
      this.alert(tag, this.spatial.mode === 'lancedb' ? 'info' : 'danger')
      this.refreshSpatial()
    } catch (e) {
      this.spatial.error = e.message
      this.alert('空间索引入库失败：' + e.message, 'danger')
    } finally {
      this._spatialBuilding = false
      if (this._spatialPending) {
        this._spatialPending = false
        this.initSpatial(true)
      }
    }
  }

  /** 当前所在的坐标系：恒星系（船尺度，几千单位）还是太阳系（真实 AU 尺度） */
  systemContext () {
    const pos = this.ship.position
    const near = this.galaxy._nearest || this.galaxy.nearest(pos)
    // 星表恒星的行星系半径是 2600–11000，抵达点在外圈还更远；
    // 6 万单位内都算"在这颗星的系里"，否则飞出去一点就被判回太阳系
    if (near && near.star && near.dist < 60000) {
      return {
        systemId: near.star.id,
        systemName: near.star.name,
        localPos: pos.clone().sub(near.star.pos),
        star: near.star,
        dist: near.dist
      }
    }
    const sunPos = this.sun.group.position
    const dSun = pos.distanceTo(sunPos)
    if (dSun < 60 * AU) {
      return {
        systemId: 'sol',
        systemName: '太阳系',
        localPos: pos.clone().sub(sunPos),
        star: null,
        dist: dSun
      }
    }
    return { systemId: null, systemName: '', localPos: null, star: near ? near.star : null, dist: near ? near.dist : Infinity }
  }

  /** 低频刷新"最近星系 / 本系最近天体"（1.2s 一次，走的是库里的 ANN） */
  async refreshSpatial () {
    if (this._spatialBusy || !this.spatial.ready) return
    this._spatialBusy = true
    try {
      const pos = this.ship.position
      const ctx = this.systemContext()
      const rows = await this.spatial.nearestSystems(pos, 5)
      let qms = this.spatial.lastQueryMs
      const bodies = ctx.systemId ? await this.spatial.nearestBodies(ctx.localPos, ctx.systemId, 3) : []
      qms += ctx.systemId ? this.spatial.lastQueryMs : 0
      this.spatialView = {
        system: ctx.systemName,
        systems: rows.map((r) => ({
          id: r.id, name: r.name, ly: worldToLy(r.distance), visited: r.visited,
          planets: r.planets, color: r.color
        })),
        bodies: bodies.map((b) => ({
          name: b.name, kind: b.kind, type: b.type,
          dist: b.distance, radiusKm: b.radius_km, ring: b.ring
        })),
        queryMs: qms
      }
    } catch (e) {
      this.spatialView = { error: e.message, systems: [], bodies: [], queryMs: 0 }
    } finally {
      this._spatialBusy = false
    }
  }

  /**
   * N：深空扫描。按预设依次切换，前几档是"星系级过滤 + 星系内精查"的两级查询：
   * 先让 LanceDB 在 systems 表里找最近一个满足条件的星系，再进 bodies 表找具体天体。
   */
  async deepScan () {
    if (!this.spatial.ready) {
      this.alert('空间索引还在编目，稍等一秒', 'info')
      return
    }
    const preset = SCAN_PRESETS[this.spatial.scanIndex % SCAN_PRESETS.length]
    this.spatial.scanIndex = (this.spatial.scanIndex + 1) % SCAN_PRESETS.length
    try {
      const res = await this.spatial.scanPreset(preset, this.ship.position, this.systemContext())
      this.spatialView = this.spatialView || { systems: [], bodies: [], queryMs: 0 }
      this.spatialView.queryMs = res.ms
      const t = res.target
      if (preset.id === 'systems') {
        const top = res.rows[0]
        this.alert(`扫描「${preset.label}」：${top.name} · ${top.ly.toFixed(1)} ly · ${res.ms} ms`, 'info')
        const star = this.spatial.starById.get(top.id)
        if (star) this.setHeading(star, { silent: true })
      } else if (t) {
        if (t.kind === 'blackhole' || t.kind === 'nebula' || t.kind === 'station' || preset.galaxyLevel) {
          const p = res.rows[0]
          this.alert(`扫描「${preset.label}」：${p.name} · 距离 ${(p.distance / AU).toFixed(1)} AU · ${res.ms} ms`, 'info')
        } else if (t.local) {
          // 本星系内命中：距离用公里/单位读数，不再报 ly
          const km = (t.distance / UNITS_PER_KM)
          const label = km > 1e6 ? (km / 1e8).toFixed(2) + ' AU' : Math.round(km).toLocaleString() + ' km'
          this.alert(`扫描「${preset.label}」：${t.name}（${t.starName}）· ${label} · ${res.ms} ms`, 'info')
        } else {
          this.alert(`扫描「${preset.label}」：${t.name}（${t.starName}）· ${t.ly.toFixed(1)} ly · ${res.ms} ms`, 'info')
          const star = this.spatial.starById.get(t.starId)
          if (star) this.setHeading(star, { silent: true })
        }
      } else {
        this.alert(`扫描「${preset.label}」：银河里没有匹配的天体`, 'danger')
      }
      this.audio.blip(520, 0.12, 'sine', 0.07)
    } catch (e) {
      this.alert('扫描失败：' + e.message, 'danger')
    }
  }

  setupPost () {
    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.72, 0.55, 0.86
    )
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
  }

  setupInput () {
    this.keys = new Set()
    this.look = { yaw: 0, pitch: 0 }        // 平滑后的转向指令
    this.rollPulse = 0                       // Q/E 单次横滚脉冲（旧字段，保留兼容）
    this.rollBurst = 0                       // Q/E 待执行的定角横滚（弧度）
    this.pointer = { dx: 0, dy: 0, x: 0, y: 0, inside: false, down: false, right: false, dragged: 0, lastX: 0, lastY: 0, uiHover: false }
    this.mouseMode = 'hover'                // hover | lock | drag
    this.lockFailed = false

    this.onKeyDown = (e) => {
      // 星图打开时独占键盘：别的键一律不落到飞船控制上
      if (this.starMap && this.starMap.open) {
        if (e.code === 'Escape' || e.code === 'KeyM') {
          e.preventDefault()
          this.closeMap()
          return
        }
        if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyE') {
          e.preventDefault()
          if (e.repeat) return
          const t = this.starMap.hover || this.starMap.selected
          if (t) this.starMap.selected = t
          this.starMapJump(this.starMap.selected)
          return
        }
        e.preventDefault()
        return
      }
      if (e.code === 'Escape') {
        this.hooks.onPause && this.hooks.onPause()
        return
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault()
      if (e.code === 'Tab') {
        e.preventDefault()
        this.toggleCamera()
        return
      }
      if (e.code === 'KeyF' && !e.repeat) {
        this.ship.assist = !this.ship.assist
        this.audio.blip(this.ship.assist ? 660 : 330, 0.08, 'sine', 0.1)
        this.alert(this.ship.assist ? '姿态辅助：开' : '姿态辅助：关 — 牛顿模式', 'info')
      }
      if (e.code === 'KeyC' && !e.repeat) this.toggleCruise()
      if (e.code === 'KeyM' && !e.repeat) this.toggleMap()
      // H：锁航向 / 再按一次解除；星图上点恒星也能设航向
      if (e.code === 'KeyH' && !e.repeat) this.lockHeadingFromAim()
      // T：锁定准星前方目标（行星 → 空格投送近地轨道；恒星 → 跃迁）
      if (e.code === 'KeyT' && !e.repeat) this.toggleAimLock()
      // G：开发者模式（无限推进 / 无限燃料 / 免伤），调试与观光用
      if (e.code === 'KeyG' && !e.repeat) this.toggleDevMode()
      // N：深空扫描 — 在空间库里按类型找最近的天体（星系 / 气巨 / 带环 / 可着陆 / 冰 / 黑洞 / 星云）
      if (e.code === 'KeyN' && !e.repeat) this.deepScan()
      // O：轨道线开关（默认关，关掉以后天空里不会再横着一根线）
      if (e.code === 'KeyO' && !e.repeat) {
        const on = this.solarSystem.toggleOrbits()
        this.alert(on ? '轨道线：开' : '轨道线：关', 'info')
      }
      // Q/E：按下瞬间排一次定角横滚（约 13°，与姿态辅助/陀螺故障状态无关），
      // 按住才是慢速连续横滚。定角部分由 rollBurst 在几十毫秒内平滑转完。
      if (e.code === 'KeyQ' && !e.repeat) this.rollBurst = clamp(this.rollBurst - 0.23, -0.7, 0.7)
      if (e.code === 'KeyE' && !e.repeat) this.rollBurst = clamp(this.rollBurst + 0.23, -0.7, 0.7)
      // 手动转向键一按就交还控制权（航向悬停锁定期结束）
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code)) this.headingHold = false
      this.keys.add(e.code)
    }
    this.onKeyUp = (e) => this.keys.delete(e.code)

    // 指针增量：锁定时浏览器给 movementX/Y；未锁定时用上一次 client 坐标做差兜底
    const delta = (e) => {
      const mx = typeof e.movementX === 'number' ? e.movementX : e.clientX - this.pointer.lastX
      const my = typeof e.movementY === 'number' ? e.movementY : e.clientY - this.pointer.lastY
      return [mx, my]
    }

    this.onMouseMove = (e) => {
      if (this.paused) return
      const [mx, my] = delta(e)
      this.pointer.lastX = e.clientX
      this.pointer.lastY = e.clientY

      // 星图打开：鼠标只服务于星图（拖动旋转 / 悬停选中），不碰飞船姿态
      if (this.starMap && this.starMap.open) {
        const rect = this.canvas.getBoundingClientRect()
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
        const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
        this.starMap.cursor.x = nx
        this.starMap.cursor.y = ny
        if (this.pointer.mapDrag) {
          this.starMap.orbit(mx, my)
          this.pointer.mapMoved += Math.abs(mx) + Math.abs(my)
        } else {
          this.starMap.hover = this.starMap.pickAt(nx, ny)
        }
        return
      }

      this.pointer.inside = true
      this.pointer.x = (e.clientX / window.innerWidth) * 2 - 1
      this.pointer.y = (e.clientY / window.innerHeight) * 2 - 1
      // 光标停在可交互 HUD 面板（星图、按钮）上时不能算悬停转向：
      // 否则去点星图右边缘，飞船会一路右转，而且刚设好的航向会被立刻解除。
      // .hud 整层是 pointer-events:none，所以能命中到非 canvas 元素就说明落在面板上。
      this.pointer.uiHover = !!(e.target && e.target !== this.canvas && e.target.closest && e.target.closest('.orbit-map, button, .dialog, .hud'))
      // 设了航向之后，只要鼠标还没真正动过，就不拿它的位置当转向指令
      // （否则光标恰好停在画面角落，静止不动也会把船顶偏，航向一秒内就被解除）
      if (this.headingHold && Math.abs(mx) + Math.abs(my) > 6) this.headingHold = false
      // 1) 指针锁定：FPS 式，直接吃增量
      if (this.locked) {
        this.pointer.dx += mx
        this.pointer.dy += my
        this.mouseMode = 'lock'
      // 2) 按住右键拖动：锁定被浏览器拒绝时的兜底（左键已让给开火）
      } else if (this.pointer.right) {
        this.pointer.dx += mx
        this.pointer.dy += my
        this.pointer.dragged += Math.abs(mx) + Math.abs(my)
        if (this.pointer.dragged > 5) this.mouseMode = 'drag'
      }
      // 3) 悬停：不按也生效，鼠标偏离屏幕中心多远就转多快
    }

    this.requestLock = () => {
      if (this.locked) return
      const c = this.canvas
      if (!c.requestPointerLock) { this.lockFailed = true; return }
      try {
        const p = c.requestPointerLock({ unadjustedMovement: true })
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            try {
              const q = c.requestPointerLock()
              if (q && typeof q.catch === 'function') q.catch(() => { this.lockFailed = true })
            } catch (err) { this.lockFailed = true }
          })
          return
        }
      } catch (err) {
        try { c.requestPointerLock() } catch (e2) { this.lockFailed = true }
      }
    }

    this.onMouseDown = (e) => {
      if (this.paused) return
      if (this.starMap && this.starMap.open) {
        if (e.button === 0) {
          this.pointer.mapDrag = true
          this.pointer.mapMoved = 0
          this.canvas.style.cursor = 'grabbing'
        }
        return
      }
      if (e.button === 0) {
        // 左键：开火（按住连发）。同时也用来请求指针锁定。
        this.pointer.down = true
        this.requestLock()
      } else if (e.button === 2) {
        // 右键：拖动转向兜底（锁定失败时用）
        this.pointer.right = true
        this.pointer.dragged = 0
        this.requestLock()
      }
    }
    this.onMouseUp = (e) => {
      if (this.starMap && this.starMap.open) {
        if (!e || e.button === 0) {
          // 没拖动就当成单击：选中光标下的目标；再点同一个 = 直接跃迁
          if (this.pointer.mapDrag && this.pointer.mapMoved < 6) {
            const t = this.starMap.hover
            if (t) {
              if (this.starMap.selected && this.starMap.selected.id === t.id) this.starMapJump(t)
              else {
                this.starMap.selected = t
                this.audio.blip(880, 0.06, 'sine', 0.06)
              }
            }
          }
          this.pointer.mapDrag = false
          this.canvas.style.cursor = 'crosshair'
        }
        return
      }
      if (e && e.button === 2) this.pointer.right = false
      else this.pointer.down = false
    }
    this.onContextMenu = (e) => e.preventDefault()
    this.onMouseLeave = () => { this.pointer.inside = false }
    this.onLockError = () => {
      this.lockFailed = true
      this.mouseMode = 'drag'
      this.alert('指针锁定不可用 — 拖动画面转向（松开后鼠标悬停也能转）', 'warn')
    }
    this.onBlur = () => {
      this.keys.clear()
      this.pointer.down = false
      this.pointer.right = false
      this.look.yaw = 0
      this.look.pitch = 0
      this.rollPulse = 0
      this.rollBurst = 0
    }

    this.onPointerLock = () => {
      this.locked = document.pointerLockElement === this.canvas
      this.state.locked = this.locked
      if (this.locked) {
        this.mouseMode = 'lock'
        this.lockFailed = false
      } else {
        this.mouseMode = 'hover'
      }
      this.state.mouseMode = this.mouseMode
    }

    this.onWheel = (e) => {
      if (this.starMap && this.starMap.open) {
        e.preventDefault()
        this.starMap.zoom(e.deltaY)
      }
    }

    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('mousemove', this.onMouseMove)
    window.addEventListener('mouseup', this.onMouseUp)
    window.addEventListener('wheel', this.onWheel, { passive: false })
    window.addEventListener('blur', this.onBlur)
    window.addEventListener('pointerlockchange', this.onPointerLock)
    document.addEventListener('pointerlockerror', this.onLockError)
    this.canvas.addEventListener('mousedown', this.onMouseDown)
    this.canvas.addEventListener('contextmenu', this.onContextMenu)
    this.canvas.addEventListener('mouseleave', this.onMouseLeave)
  }

  toggleCamera () {
    this.camMode = this.camMode === 'cockpit' ? 'chase' : 'cockpit'
    this.state.camMode = this.camMode
    this.audio.blip(500, 0.06, 'sine', 0.08)
  }

  toggleCruise () {
    const s = this.ship
    if (!s.cruise && s.fuel < 4 && !s.dev) {
      this.alert('推进剂不足 — 无法进入巡航', 'warn')
      return
    }
    s.cruise = !s.cruise
    if (s.cruise) s.throttle = Math.max(s.throttle, 0.7)
    this.state.cruise = s.cruise
    this.audio.blip(s.cruise ? 880 : 420, 0.12, 'sine', 0.09)
    this.alert(s.cruise ? '巡航推进已接通 — 极速 2600 单位/秒' : '巡航推进关闭 — 惯性滑行', 'info')
  }

  /** 开发者模式：无限推进（燃料不消耗、推重与极速放大）、免伤、跃迁免燃料。
   *  G 键切换，HUD 右上角常驻指示。 */
  toggleDevMode () {
    this.dev = !this.dev
    this.ship.dev = this.dev
    this.state.dev = this.dev
    if (this.dev) {
      this.ship.fuel = MAX_FUEL
      this.ship.hull = 100
    }
    this.audio.blip(this.dev ? 1040 : 300, 0.14, 'square', 0.07)
    this.alert(
      this.dev
        ? '开发者模式：开 — 无限推进 / 无限燃料 / 免伤 / 跃迁免费'
        : '开发者模式：关 — 恢复常规物理与消耗',
      this.dev ? 'info' : 'warn'
    )
  }

  // M：打开 / 关闭三维星图（独立场景，打开时游戏逻辑暂停）
  toggleMap () {
    const open = !this.starMap.open
    this.starMap.setOpen(open)
    this.state.starMap = this.buildStarMapState()
    this.audio.blip(open ? 620 : 400, 0.08, 'sine', 0.07)
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock()
      this.alert('三维星图 — 拖动旋转 · 滚轮缩放 · 点击选中 · 空格跃迁', 'info')
    }
  }

  closeMap () {
    if (!this.starMap.open) return
    this.starMap.setOpen(false)
    this.state.starMap = null
  }

  // 星图里选定目标后跳过去：行星 → 近地轨道，恒星 → 1.35 AU
  starMapJump (target) {
    const t = target || this.starMap.selected || this.starMap.hover
    if (!t) { this.alert('星图：先选中一个目标', 'warn'); return }
    if (t.kind === 'sun') {
      this.alert('太阳在星图上是个空洞 — 它不存在了，跃迁无法锁定', 'warn')
      this.audio.alarm()
      return
    }
    const w = this.warp
    if (w.phase === 'transit') return
    const dist = t.pos.distanceTo(this.ship.position)
    const cost = this.warpCostFor(t, dist)
    if (!this.ship.dev && this.ship.fuel < cost) {
      this.alert(`燃料不足：这次跃迁需要 ${cost.toFixed(0)}%`, 'danger')
      return
    }
    w.pending = { ...t, cost, fromMap: true }
    this.closeMap()
    w.phase = 'transit'
    w.t = 0
    w.teleported = false
    w.charge = 1
    this.audio.boom(0.5)
    this.shake(0.7, 1.0)
  }

  warpCostFor (t, dist) {
    if (t.kind === 'planet') return 6
    return clamp(4 + (dist / LY) * 1.4, 6, 40)
  }

  // ── 设定航向 / 自动对准 ────────────────────────────────────────────────
  // 期望姿态：让船体 −Z（机头）指向 dir。Matrix4.lookAt 生成的正是"相机朝向"，
  // 与 Ship.forward() 的 −Z 约定一致，可直接当船的姿态用。
  aimQuaternion (dir) {
    const up = Math.abs(dir.y) > 0.985 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), dir, up)
    return new THREE.Quaternion().setFromRotationMatrix(m)
  }

  setHeading (star, { silent = false } = {}) {
    if (!star) return
    if (this.heading && this.heading.id === star.id) { this.clearHeading(); return }
    this.heading = star
    this.headingLockT = 0
    this.headingHold = true
    // 目标就在抵达范围内：直接标「已就位」，不再喊「自动对准中」，
    // 否则会出现「航向设定 → 已就位」两条连着的提示
    const near = star.pos.distanceTo(this.ship.position) < WARP_ARRIVE * 1.15
    star.arrived = near
    // 先把完整字段填上：HUD 会立刻读到 state.heading，缺 distLy 会在下一帧崩掉
    this.state.heading = {
      name: star.name,
      hip: star.hip,
      ly: star.ly,
      distLy: worldToLy(star.pos.distanceTo(this.ship.position)),
      aligned: false,
      arrived: near
    }
    this.audio.blip(940, 0.14, 'sine', 0.09)
    if (!silent) {
      if (near) {
        this.state.headingArrived = star.name
        this.alert(`已就位：${star.name}（HIP ${star.hip} · ${star.ly.toFixed(1)} ly）— 按 H 或点其他恒星更换航向`, 'info')
      } else {
        this.alert(`航向设定：${star.name}（HIP ${star.hip} · ${star.ly.toFixed(1)} ly）— 自动对准中，空格跃迁直达`, 'info')
      }
    }
  }

  clearHeading (silent = false) {
    if (!this.heading) return
    this.heading = null
    this.headingHold = false
    this.state.heading = null
    if (!silent) this.alert('航向已解除 — 自由漫游', 'info')
  }

  // H 键：优先锁准星里最居中的恒星；锥内没有就锁最近的恒星
  lockHeadingFromAim () {
    if (this.heading) { this.clearHeading(); return }
    const aimed = this.pickWarpTarget()
    const star = aimed || (this.galaxy.nearest(this.ship.position).star)
    if (!star) return
    this.setHeading(star)
  }

  // 星图点选（OrbitMap 传来快照里的 star 条目）
  setHeadingFromMap (m) {
    if (!m) return
    const star = this.galaxy.stars.find(s => s.hip === m.hip) || this.galaxy.stars[m.idx]
    if (star) this.setHeading(star)
  }

  updateHeading (dt, pitch, yaw, warping) {
    const h = this.heading
    const s = this.ship
    if (!h || !s.alive) return

    // 玩家主动转向 → 交还控制权（阈值留大一点，避免手抖误解除）
    if (!warping && (Math.abs(yaw) > 0.30 || Math.abs(pitch) > 0.30)) {
      this.clearHeading()
      return
    }

    const to = h.pos.clone().sub(s.position)
    const dist = to.length()
    // 已经在目标附近：保留航向、标「已就位」而不清掉。
    // 旧写法在这里直接 clearHeading，导致「点星图设一颗就在旁边的星」等于点了没反应。
    if (dist < WARP_ARRIVE * 1.15) {
      if (!h.arrived) {
        h.arrived = true
        this.state.headingArrived = h.name
        if (this.state.heading) this.state.heading.arrived = true
        this.alert(`已就位：${h.name} — 按 H 或点其他恒星更换航向`, 'info')
      }
      s.angularVelocity.multiplyScalar(Math.exp(-dt * 6))
      return
    }
    if (h.arrived) { h.arrived = false; if (this.state.heading) this.state.heading.arrived = false }

    this.headingLockT += dt
    const dir = to.normalize()
    const qt = this.aimQuaternion(dir)
    // 约 50°/s 的转向速率：180° 大概 3.6 秒，看得出"船在掉头"但不磨人
    s.root.quaternion.rotateTowards(qt, dt * 0.88)
    s.angularVelocity.multiplyScalar(Math.exp(-dt * 5))
    if (this.headingLockT < 0.4) this.shakeAmt = Math.max(this.shakeAmt, 0.05)
  }

  // ── 大气突入 ──────────────────────────────────────────────────────────
  updateAtmosphere (dt, warping) {
    const a = this.atmosphere
    if (!a) return
    if (warping) { a.reset(); return }

    const s = this.ship
    const e = a.update(dt, s, this.solarSystem.bodies)
    this.state.entry = {
      on: e.on, q: e.q, alt: e.alt, depth: e.depth, name: e.name || ''
    }
    if (!e.on) return

    // 阻力：越深越狠，直接把巡航速度啃掉（这是"突入"真正的代价）
    const dragK = Math.min(1, (e.drag || 0) * 1.1)
    s.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.15 * dragK))

    // 气动加热：比常规散热快一个量级，只在层内有效
    s.heat = Math.min(100, s.heat + e.q * 52 * dt)

    // 深层突入：结构应力；不掉结局，只把船压到 12 点结构下限
    if (e.depth > 0.7 && e.q > 0.3) {
      const burn = e.q * (e.depth - 0.7) * 30 * dt
      if (s.hull > 12) s.hull = Math.max(12, s.hull - burn)
      this.shakeAmt = Math.max(this.shakeAmt, e.q * 0.5)
    } else {
      this.shakeAmt = Math.max(this.shakeAmt, e.q * 0.2)
    }

    if (e.q > 0.2) this.mission.onAtmoEntry(e.name, e.id)
  }

  // ── 星域配色 ──────────────────────────────────────────────────────────
  // 每 0.4s 采样一次所在星区，把三组基色与银河带强度平滑喂给星云穹顶。
  // 不能直接赋值：颜色突变会在屏幕上"啪"地换一层天，必须插值。
  updateSector (dt, pos) {
    this._sectorT = (this._sectorT || 0) - dt
    if (this._sectorT <= 0 || !this._sector) {
      this._sectorT = 0.4
      this._sector = sectorAt(pos)
      this.state.sector = this._sector.name
    }
    const mat = this.starfield && this.starfield.userData && this.starfield.userData.domeMat
    if (!mat) return
    const u = mat.uniforms
    const k = 1 - Math.exp(-dt * 0.9)
    u.uA.value.lerp(new THREE.Vector3(this._sector.a[0], this._sector.a[1], this._sector.a[2]), k)
    u.uB.value.lerp(new THREE.Vector3(this._sector.b[0], this._sector.b[1], this._sector.b[2]), k)
    u.uC.value.lerp(new THREE.Vector3(this._sector.c[0], this._sector.c[1], this._sector.c[2]), k)
    u.uBand.value += (this._sector.band - u.uBand.value) * k
  }

  // ── 陨石开采 ──────────────────────────────────────────────────────────
  // 贴近富矿后按住 R：开采进度条走满一块矿石，精炼成聚变推进剂（燃料）
  updateMining (dt) {
    const a = this.asteroids
    const s = this.ship
    const st = this.mining
    if (!a || !s) return
    const hit = a.nearest(s.position, dt)
    if (!hit) {
      st.progress = Math.max(0, st.progress - dt * 1.4)
      st.id = null
      st.holding = false
      this.state.mining = null
      return
    }
    const dep = hit.dep
    if (st.id !== dep.id) { st.id = dep.id; st.progress = 0 }

    const holding = this.keys.has('KeyR') && this.warp.phase !== 'transit' && s.alive
    const full = s.fuel >= MAX_FUEL - 0.5
    st.holding = holding
    if (holding && !full) {
      st.progress += dt / (2.6 * dep.hardness)
      this.shakeAmt = Math.max(this.shakeAmt, 0.07)
      if (st.progress >= 1) {
        st.progress = 0
        const gained = a.mine(dep)
        s.fuel = Math.min(MAX_FUEL, s.fuel + gained)
        this.audio.confirm()
        this.alert(`矿石采出：${dep.name} · 推进剂 +${gained}%`, 'info')
      }
    } else {
      st.progress = Math.max(0, st.progress - dt * 1.8)
    }

    this.state.mining = {
      name: dep.name,
      ore: dep.ore,
      oreMax: dep.oreMax,
      color: '#' + new THREE.Color(dep.kind.color).getHexString(),
      progress: st.progress,
      dist: hit.dist,
      holding,
      full
    }
  }

  // ── 陨石碎块回收 ──────────────────────────────────────────────────────
  // 炮击碎裂的岩石会掉出矿块，飞到跟前自动收进货舱：一部分精炼成推进剂，
  // 同时记进矿物账本（HUD 的 ORE）。
  updatePickups () {
    const a = this.asteroids
    if (!a) return
    const got = a.collect(this.ship.position, 52)
    if (!got) return
    this.ship.fuel = Math.min(MAX_FUEL, this.ship.fuel + got.fuel)
    this.state.ore = (this.state.ore || 0) + 1
    this.audio.confirm()
    this.alert(`回收 ${got.kind.name} · 推进剂 +${got.fuel.toFixed(1)}% · 矿物 ${this.state.ore}`, 'info')
  }

  // ── 第三方空战 ────────────────────────────────────────────────────────
  updateSkirmish (dt) {
    const transit = this.warp.phase === 'transit'
    this.skirmishTimer -= dt
    if (!transit) this.skirmish.update(dt, this.ship.position, this.ship.velocity.length(), this.ship.velocity)
    if (!this.skirmish.active && !transit && this.skirmishTimer <= 0) this.spawnSkirmish()
  }

  spawnSkirmish (dist) {
    const d = dist || (2400 + Math.random() * 2200)
    const dir = new THREE.Vector3(
      Math.random() * 2 - 1,
      (Math.random() - 0.5) * 0.7,
      Math.random() * 2 - 1
    )
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1)
    dir.normalize()
    if (dir.dot(this.ship.forward()) < -0.15) dir.negate()   // 尽量落在前半球，找得到

    const center = this.ship.position.clone().addScaledVector(dir, d)
    this.skirmish.spawn(center, Math.random() < 0.45 ? 3 : 2)
    this.skirmishTimer = 70 + Math.random() * 70
    this.state.skirmishKills = 0
    this.alert(`长程扫描：${(d / AU).toFixed(1)} AU 外检测到第三方交火 — 两派不明战机`, 'warn')
    this.audio.blip(150, 0.7, 'sawtooth', 0.045)
  }

  resetShip () {
    // 深空漂流起点：远离一切天体，船在缓慢自旋中醒来
    const az = 2.42
    const r = 2.15 * AU
    const pos = new THREE.Vector3(Math.cos(az) * r, 34, Math.sin(az) * r)
    this.ship.reset(pos)

    this.ship.root.quaternion.setFromEuler(new THREE.Euler(0.34, 2.05, 0.62))
    this.ship.angularVelocity.set(0.13, 0.05, 0.15)
    this.ship.gyroFault = true
    this.ship.velocity.set(4.2, -1.1, 5.6)   // 缓慢惯性滑行，不再朝任何天体坠落
    this.rollBurst = 0

    this.camMode = 'chase'
    this.state.camMode = 'chase'
    this.camPos = pos.clone().add(new THREE.Vector3(0, 7, 26))

    // 幻象：太阳在星图上消失了，但它出现在飞船侧后方，并会一路跟着
    this.phantom = {
      dist: PHANTOM_START_DIST,
      targetDist: PHANTOM_START_DIST,
      az: az + 0.62,
      el: 0.14,
      intensity: 0.4,
      targetIntensity: 0.4,
      pulse: 1
    }
    this.placePhantom()

    // 漫游状态复位
    this.ship.cruise = false
    this.state.cruise = false
    if (this.warp) {
      this.warp.phase = 'idle'
      this.warp.charge = 0
      this.warp.t = 0
      this.warp.cooldown = 0
      this.warp.target = null
      this.warp.teleported = false
      this.warp.needsRelease = false
    }
    if (this.galaxy) {
      this.galaxy.visited.clear()
      this.state.visited = 0
    }
    this.state.jumps = 0
    if (this.skirmish) this.skirmish.clear()
    this.skirmishTimer = 26 + Math.random() * 26
    this.state.skirmishKills = 0
  }

  placePhantom () {
    const p = this.phantom
    if (!p) return
    const dir = new THREE.Vector3(
      Math.cos(p.az) * Math.cos(p.el),
      Math.sin(p.el),
      Math.sin(p.az) * Math.cos(p.el)
    )
    this.sun.group.position.copy(this.ship.position).addScaledVector(dir, p.dist)
    // 视觉尺寸：距离越远整体越大，屏幕上的角径保持"舷窗外一颗太阳"的量级；
    // 它越靠近，看上去越大 —— 但玩家自己怎么飞，它的大小都不会变（无视差）。
    const scale = Math.pow(p.dist / PHANTOM_START_DIST, 0.7) * 16
    this.sun.setVisualScale(clamp(scale, 1.2, 40))
  }

  setPhantomTarget (dist, intensity) {
    if (!this.phantom) return
    // 幻象默认与船保持距离，但当玩家主动朝它飞时，它会"让开"——所以下限放到了可触及范围
    if (dist !== undefined && dist !== null) this.phantom.targetDist = Math.max(PHANTOM_TOUCH_DIST * 0.5, dist)
    if (intensity !== undefined && intensity !== null) this.phantom.targetIntensity = clamp(intensity, 0, 1)
  }

  updatePhantom (dt) {
    const p = this.phantom
    if (!p) return
    // 幻象缓慢绕着船漂移、缓慢逼近 —— 它不是在物理上存在，是在"跟着你"
    p.az += dt * 0.014
    p.dist = lerp(p.dist, p.targetDist, 1 - Math.exp(-dt * 0.5))
    p.intensity = lerp(p.intensity, p.targetIntensity, 1 - Math.exp(-dt * 0.35))
    const flick = 0.86 + 0.14 * Math.sin(this.elapsed * 2.1) + 0.05 * Math.sin(this.elapsed * 7.7)
    p.pulse = clamp(flick, 0.55, 1.15)
    this.placePhantom()
    this.sun.setPhantom(p.intensity, p.pulse)
  }

  // ── 跃迁 ──────────────────────────────────────────────────────────────
  // 返回 true 表示这次抵达是新恒星（调用方据此合并提示）
  checkStarArrival (near, fromJump = false) {
    if (!near || !near.star || near.dist > 2.2 * AU) return false
    if (this.galaxy.visited.has(near.star.id)) return false
    this.galaxy.visited.add(near.star.id)
    this.state.visited = this.galaxy.visited.size
    // 库里的 visited 同步置真：HUD 的"最近星系"列表与探访统计都从库里来
    if (this.spatial) this.spatial.markVisited(near.star.id)
    this.audio.confirm()
    const tag = fromJump ? '跃迁抵达' : '抵达'
    this.alert(`${tag} ${near.star.name} — 已探访 ${this.galaxy.visited.size}/${this.galaxy.allStars().length} 颗恒星`, 'info')
    if (this.mission && this.mission.onStarVisit) this.mission.onStarVisit(near.star)
    return true
  }

  // 机头正前方（准星）能锁定的目标：先看太阳系行星，再看恒星。
  // 行星的判定锥很窄（dot 0.9993 ≈ 2.1°），否则 1 AU 外的地球会一直被"吸"在准星上。
  pickAimTarget () {
    const s = this.ship
    const fwd = s.forward()
    let best = null
    let bestDot = 0.9993
    for (const b of this.solarSystem.bodies) {
      const to = b.holder.position.clone().sub(s.position)
      const d = to.length()
      if (d < b.radius * 4) continue
      const dot = to.normalize().dot(fwd)
      if (dot > bestDot) {
        bestDot = dot
        best = {
          kind: 'planet',
          id: 'solar:' + b.data.id,
          name: b.data.name,
          pos: b.holder.position.clone(),
          body: b,
          radius: b.radius,
          color: 0x9fd8ff
        }
      }
    }
    if (best) return best
    bestDot = WARP_CONE
    // 全星池（含星表 1 万颗）：不 new 向量，避免每帧上万次分配
    const to = this._aimV || (this._aimV = new THREE.Vector3())
    const stars = this.galaxy.allStars()
    for (let i = 0; i < stars.length; i++) {
      const st = stars[i]
      to.subVectors(st.pos, s.position)
      const d = to.length()
      if (d < WARP_ARRIVE * 1.2) continue
      const dot = to.divideScalar(d).dot(fwd)
      if (dot > bestDot) { bestDot = dot; best = st }
    }
    return best
  }

  // 每帧刷准星目标（T 键锁定，空格跃迁）
  updateAim () {
    const t = this.pickAimTarget()
    this.aimTarget = t
    if (this.aimLock && (!t || t.id !== this.aimLock.id)) {
      // 锁定的目标已经不在准星里：保持锁定，但距离照实刷
      this.aimLock.pos = this.aimLock.body ? this.aimLock.body.holder.position : this.aimLock.pos
    }
  }

  // T 键：锁定 / 解除锁星
  toggleAimLock () {
    if (this.aimLock) {
      this.aimLock = null
      this.audio.blip(360, 0.08, 'sine', 0.06)
      this.alert('目标锁定已解除', 'info')
      return
    }
    const t = this.aimTarget || this.pickAimTarget()
    if (!t) { this.alert('准星前方没有可锁定目标 — 把机头对准星体', 'warn'); return }
    this.aimLock = t
    this.audio.blip(980, 0.12, 'sine', 0.08)
    const d = t.pos.distanceTo(this.ship.position)
    this.alert(
      t.kind === 'planet'
        ? `锁定 ${t.name} · ${(d / AU).toFixed(4)} AU — 空格跃迁投送近地轨道`
        : `锁定 ${t.name}（HIP ${t.hip}）· ${(d / LY).toFixed(2)} ly — 空格跃迁`,
      'info'
    )
  }

  pickWarpTarget () {
    const s = this.ship
    // 手动锁定的目标优先（星图 / T 键）
    if (this.aimLock && this.aimLock.pos.distanceTo(s.position) > (this.aimLock.radius || 0) * 3 + WARP_ARRIVE * 0.2) {
      return this.aimLock.kind === 'planet'
        ? { ...this.aimLock, pos: this.aimLock.body.holder.position }
        : this.aimLock
    }
    // 设定了航向就以航向为准，不再要求机头对准（自动对准会把它转过来）
    if (this.heading && this.heading.pos.distanceTo(s.position) > WARP_ARRIVE * 1.2) {
      return this.heading
    }
    // 准星里的行星：近距离（同一轨道附近）才让行星压过恒星，
    // 否则站在地球旁边瞄准火星时，程序会跑去跳一颗几百光年外的恒星
    const aim = this.aimTarget
    if (aim && aim.kind === 'planet') {
      const d = aim.pos.distanceTo(s.position)
      if (d < 6 * AU) return { ...aim, pos: aim.body.holder.position }
    }
    if (aim && aim.kind === 'star') return aim
    const fwd = s.forward()
    let best = null
    let bestDot = WARP_CONE
    const to = this._warpV || (this._warpV = new THREE.Vector3())
    const stars = this.galaxy.allStars()
    for (let i = 0; i < stars.length; i++) {
      const st = stars[i]
      to.subVectors(st.pos, s.position)
      const d = to.length()
      if (d < WARP_ARRIVE * 1.2) continue
      const dot = to.divideScalar(d).dot(fwd)
      if (dot > bestDot) { bestDot = dot; best = st }
    }
    return best
  }

  updateWarp (dt) {
    const w = this.warp
    if (!w) return
    if (w.cooldown > 0) w.cooldown = Math.max(0, w.cooldown - dt)

    const holding = this.keys.has('Space')
    if (!holding) w.needsRelease = false
    const canWarp = !this.state.finished && (this.ship.dev || this.ship.fuel >= WARP_FUEL_COST)

    if (w.phase === 'idle') {
      w.charge = Math.max(0, w.charge - dt * 2.4)
      w.target = holding ? this.pickWarpTarget() : null
      if (holding && canWarp && !w.needsRelease && w.cooldown <= 0) {
        w.phase = 'charge'
        w.charge = 0
        this.audio.blip(160, 0.35, 'sine', 0.06)
      }
      return
    }

    if (w.phase === 'charge') {
      if (!holding || !canWarp) {
        w.phase = 'idle'
        w.charge = 0
        this.audio.blip(120, 0.18, 'sine', 0.05)
        return
      }
      w.charge = Math.min(1, w.charge + dt / WARP_CHARGE_TIME)
      w.target = this.pickWarpTarget()
      // 充能时船身轻微震动
      this.shakeAmt = Math.max(this.shakeAmt, w.charge * 0.22)
      if (w.charge >= 1) {
        w.phase = 'transit'
        w.t = 0
        w.teleported = false
        this.audio.boom(0.45)
      }
      return
    }

    if (w.phase === 'transit') {
      w.t += dt
      const p = clamp(w.t / WARP_TRANSIT, 0, 1)
      // 穿越过程中冻结运动；但落地之后不能再清速度，否则近地轨道投送给的
      // 圆轨道速度会被接下来的几帧抹成 0，船直接从轨道上掉下来
      if (!w.teleported) this.ship.velocity.set(0, 0, 0)
      this.ship.angularVelocity.multiplyScalar(0.9)
      if (!w.teleported && p >= 0.46) {
        w.teleported = true
        this.executeJump()
      }
      if (p >= 1) {
        w.phase = 'idle'
        w.charge = 0
        w.cooldown = WARP_COOLDOWN
        w.needsRelease = true
      }
    }
  }

  executeJump () {
    const s = this.ship
    const w = this.warp
    const fwd = s.forward()
    const pending = w.pending
    w.pending = null
    this.aimLock = null

    // 行星目标：直接投送到近地轨道（一次跃迁到位，不再"落到旁边再飞过去"）
    if (pending && pending.kind === 'planet') {
      this.jumpToLowOrbit(pending)
      return
    }

    const target = pending || w.target
    // 准星锁定 / 星图选中的行星：都走近地轨道投送
    if (target && target.kind === 'planet') {
      this.jumpToLowOrbit(target)
      return
    }
    const delta = new THREE.Vector3()

    if (target) {
      const to = target.pos.clone().sub(s.position)
      const dist = to.length()
      // 恒星落到它自己的行星系里（星表星系是船尺度，1.35 AU 会停在四百万倍远外）
      const arriveAt = target.kind === 'star'
        ? this.starSystems.arrivalRadius(target)
        : WARP_ARRIVE
      if (dist > arriveAt * 1.5) {
        // 星图里点选的恒星 = 一次性长途跃迁（哪怕几百光年也只走一跳），
        // 否则 0.46 ly 的单跳上限会让星图上 99% 的星永远到不了
        const travel = pending && pending.fromMap
          ? Math.max(0, dist - arriveAt * 0.9)
          : Math.min(dist - arriveAt, WARP_RANGE * 3.2)
        delta.copy(to.normalize()).multiplyScalar(travel)
      } else {
        delta.copy(fwd).multiplyScalar(WARP_RANGE)
      }
    } else {
      delta.copy(fwd).multiplyScalar(WARP_RANGE)
    }

    s.position.add(delta)
    // 落到恒星系里就把机头转向这颗恒星：跃迁完正对着一颗星，而不是背对着它
    if (target && target.kind === 'star') {
      const look = target.pos.clone().sub(s.position)
      if (look.lengthSq() > 1) s.root.quaternion.copy(this.aimQuaternion(look.normalize()))
    }
    // 不让跃迁把船扔出银河盘（远景星场会消失）
    const maxR = GALAXY_RADIUS * 1.08
    if (s.position.length() > maxR) s.position.setLength(maxR)
    s.velocity.copy(fwd).multiplyScalar(s.cruise ? 1300 : 160)
    const cost = (pending && pending.cost) || WARP_FUEL_COST
    s.fuel = s.dev ? MAX_FUEL : Math.max(0, s.fuel - cost)

    this.state.flash = 1
    this.state.jumps = (this.state.jumps || 0) + 1
    this.shake(1.1, 1.5)
    this.audio.boom(0.9)

    // 幻象跟着船走；剧情锚点跟着走，保证故事线仍然可达
    this.placePhantom()
    if (this.mission && this.mission.onWarp) this.mission.onWarp(delta)

    this.state.lastJump = {
      dist: delta.length() / LY,
      target: target ? target.name : '自由跃迁'
    }

    // 落地就在某颗恒星旁边时，只发一条"跃迁抵达"，不再叠一条"跃迁完成"
    const arrived = this.checkStarArrival(this.galaxy.nearest(s.position), true)
    if (!arrived) {
      if (target) {
        const rest = target.pos.distanceTo(s.position) / LY
        this.alert(`跃迁完成 · ${target.name} 距 ${rest.toFixed(2)} 光年`, 'info')
      } else {
        this.alert(`自由跃迁 ${(WARP_RANGE / LY).toFixed(2)} 光年 — 星图重新定位`, 'info')
      }
    }

    // 偶尔直接跳进一场交火现场
    if (Math.random() < 0.35) this.spawnSkirmish(1800 + Math.random() * 2200)
  }

  /**
   * 近地轨道投送：把飞船放到行星 1.10R 的高度，并直接给一个圆轨道速度。
   * 真实 μ 下这个速度是 sqrt(μ/r)（地球 1.10R 处约 1600 u/s，低于 MAX_SPEED 2400），
   * 所以落地就在绕转，不会一头栽下去；玩家想降落就自己反推减速。
   */
  jumpToLowOrbit (t) {
    // 必须等本帧行星位置定稿后再落点：跃迁是 update 的前半段，
    // 而太阳系位置在 update 末尾才算完。当场落点会拿上一帧的行星位置，
    // 这一帧的行星随后就飞出上百个半径，轨道直接泡汤。
    this.pendingOrbit = t
  }

  /** 真正执行落轨。只允许在 solarSystem.update 之后调用。 */
  _insertLowOrbit (t) {
    const s = this.ship
    const b = t.body
    if (!b) return
    const R = b.dispRadius || b.radius
    const center = b.holder.position

    // 接近方向：从飞船当前所在方位切入，落点就在玩家看得见的那一面
    const dir = s.position.clone().sub(center)
    if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0)
    dir.normalize()
    dir.y += 0.18
    dir.normalize()

    const altR = 1.09 + Math.random() * 0.03
    const r = R * altR
    s.position.copy(center).addScaledVector(dir, r)

    // 圆轨道速度：真 μ，切向沿轨道方向
    const mu = b.mu || 0
    const v = mu > 0 ? Math.sqrt(mu / r) : 0
    const tang = new THREE.Vector3(0, 1, 0).cross(dir)
    if (tang.lengthSq() < 1e-8) tang.set(1, 0, 0)
    tang.normalize()
    // 圆轨道速度走 gravVel（惯性通道），不走 s.velocity：
    // 后者归飞行辅助管，辅助会把"侧向漂移"当成需要刹掉的东西，一秒就把轨道抹平。
    s.velocity.set(0, 0, 0)
    s.angularVelocity.set(0, 0, 0)
    if (!this.gravVel) this.gravVel = new THREE.Vector3()
    this.gravVel.copy(tang).multiplyScalar(v * 0.985)

    // 机头顺着轨道方向、再压低约 20° 看向地面：
    // 纯切向时星球全挤在画面一侧，压低一点才有"贴地飞"的压迫感
    const nose = tang.clone().multiplyScalar(0.94).addScaledVector(dir, -0.34).normalize()
    s.root.quaternion.copy(this.aimQuaternion(nose))

    const cost = (t.cost) || WARP_FUEL_COST
    s.fuel = s.dev ? MAX_FUEL : Math.max(0, s.fuel - cost)

    this.state.flash = 1
    this.state.jumps = (this.state.jumps || 0) + 1
    this.state.lastJump = { dist: 0, target: b.data.name + ' · 近地轨道' }
    this.shake(1.3, 1.6)
    this.audio.boom(0.9)
    this.placePhantom()
    if (this.mission && this.mission.onWarp) this.mission.onWarp(new THREE.Vector3())

    const altKm = Math.round((r - b.radius) * KM_PER_UNIT)
    this.alert(
      `近地轨道投送完成 · ${b.data.name} · 高度 ${altKm.toLocaleString()} km · 圆轨道 ${v.toFixed(0)} u/s`,
      'info'
    )
    if (Math.random() < 0.22) this.spawnSkirmish(2400 + Math.random() * 2000)
  }

  // ── 生命周期 ──────────────────────────────────────────────────────────
  start () {
    if (this.running) return
    this.running = true
    this.paused = false
    this.audio.init()
    this.audio.resume()
    this.clock.start()
    this.loop()
    // GPU 侧只提示一次：软件渲染时要让玩家知道不是游戏卡，是浏览器没吃到显卡
    if (this.gpu) {
      if (this.gpu.software) {
        this.alert(`图形：当前是软件渲染（${this.gpu.shortName}）— 请在浏览器设置里开启"使用硬件加速"`, 'danger')
      } else {
        this.alert(`图形：${this.gpu.snapshot().tier} · GPU 已启用（${this.gpu.shortName}）`, 'info')
      }
    }
  }

  pause () {
    this.paused = true
    if (document.pointerLockElement) document.exitPointerLock()
    this.audio.setThrust(0, false)
  }

  resume () {
    this.paused = false
    this.clock.getDelta()
    this.audio.resume()
  }

  restart () {
    for (const w of [...this.waypoints]) this.removeWaypoint(w)
    this.resetShip()
    this.mission.reset()
    this.days = 0
    this.elapsed = 0
    this.shakeAmt = 0
    this.state.hull = 100
    this.state.heat = 34
    this.state.radiation = 0
    this.state.alerts = []
    this.state.flash = 0
    this.state.dead = false
    if (this.atmosphere) this.atmosphere.reset()
    this.heading = null
    this.headingLockT = 0
    this.headingHold = false
    this.state.heading = null
    this.state.headingArrived = ''
    this.state.finished = false
    this.state.result = ''
    this.state.cmeActive = false
    this.paused = false
    this.clock.getDelta()
    this.audio.confirm()
  }

  dispose () {
    this.running = false
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.resize)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('mousemove', this.onMouseMove)
    window.removeEventListener('mouseup', this.onMouseUp)
    window.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('blur', this.onBlur)
    window.removeEventListener('pointerlockchange', this.onPointerLock)
    document.removeEventListener('pointerlockerror', this.onLockError)
    this.canvas.removeEventListener('mousedown', this.onMouseDown)
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave)
    this.audio.dispose()
    this.renderer.dispose()
  }

  // ── 对外接口（供 Mission / UI 调用）────────────────────────────────────
  say (speaker, text) {
    this.state.dialogueSeq++
    this.hooks.onDialogue && this.hooks.onDialogue(speaker, text, this.state.dialogueSeq)
    this.audio.blip(720, 0.05, 'sine', 0.06)
    this.state.log.push({ speaker, text, t: this.elapsed })
    if (this.state.log.length > 60) this.state.log.shift()
  }

  setObjective (text, sub = '') {
    this.state.objective = text
    this.state.objectiveSub = sub
  }

  setProgress (n, total) {
    this.state.progress = { n, total }
  }

  alert (text, level = 'info') {
    const last = this.state.alerts[this.state.alerts.length - 1]
    if (last && last.text === text && last.ttl > 2.6) return
    const id = ++this.alertId
    this.state.alerts.push({ id, text, level, ttl: 4.2 })
    if (this.state.alerts.length > 4) this.state.alerts.shift()
    if (level === 'danger') this.audio.alarm()
  }

  flash (v) {
    this.state.flash = Math.max(this.state.flash, v)
  }

  shake (amt, dur = 1) {
    this.shakeAmt = Math.max(this.shakeAmt, amt)
    this.shakeDur = dur
  }

  finish (type) {
    if (this.state.finished) return
    this.state.finished = true
    this.state.result = type
    if (document.pointerLockElement) document.exitPointerLock()
    this.audio.setThrust(0, false)
    this.audio.setRoar(0.1)
    this.hooks.onFinish && this.hooks.onFinish(type)
  }

  addWaypoint (pos, label, color = 0x5ce0ff) {
    const group = new THREE.Group()
    group.position.copy(pos)

    const ringMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false
    })
    const ring = new THREE.Mesh(new THREE.TorusGeometry(15, 0.5, 8, 64), ringMat)
    group.add(ring)
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(15, 0.16, 8, 64), ringMat.clone())
    ring2.material.opacity = 0.45
    ring2.rotation.x = Math.PI / 2
    group.add(ring2)

    const core = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 12), ringMat.clone())
    group.add(core)

    // 光晕
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const ctx = c.getContext('2d')
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(160,240,255,0.85)')
    g.addColorStop(0.35, 'rgba(60,190,255,0.25)')
    g.addColorStop(1, 'rgba(30,120,220,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(c), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9
    }))
    sprite.scale.setScalar(52)
    group.add(sprite)

    this.scene.add(group)
    const wp = { id: ++this.wpId, group, label, color, ring, ring2, core }
    this.waypoints.push(wp)
    return wp
  }

  removeWaypoint (wp) {
    if (!wp) return
    const i = this.waypoints.indexOf(wp)
    if (i >= 0) this.waypoints.splice(i, 1)
    this.scene.remove(wp.group)
    wp.group.traverse(o => {
      if (o.geometry) o.geometry.dispose()
      if (o.material) {
        if (o.material.map) o.material.map.dispose()
        o.material.dispose()
      }
    })
  }

  // ── 主循环 ────────────────────────────────────────────────────────────
  loop = () => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.loop)
    const raw = this.clock.getDelta()
    const dt = Math.min(raw, 0.05)
    // GPU 侧：滚动帧时间 → 动态分辨率（软件渲染时先把分辨率压下来保住操作手感）
    if (this.gpu) this.gpu.tick(raw * 1000)

    // 星图：模拟暂停，只更新星图自己的相机与选中态，然后单独渲染它的场景
    if (this.starMap && this.starMap.open) {
      this.starMap.update(dt, this.ship.position)
      this._smT = (this._smT || 0) + dt
      if (this._smT > 0.1) {
        this._smT = 0
        this.state.starMap = this.buildStarMapState()
      }
      this.renderer.render(this.starMap.scene, this.starMap.camera)
      return
    }

    if (this.paused) {
      this.composer.render()
      return
    }
    this.update(dt)
    this.composer.render()
  }

  update (dt) {
    this.elapsed += dt
    // 局部惯性系：贴近某颗行星时冻结太阳系计时。
    // TIME_SCALE 5e5 下行星每秒跑 3e9 单位（地球 30 km/s × 5e5），一帧就能挪出
    // 几十个行星半径；任何"随行星一起动"的近似都会在几帧内把轨道甩飞。
    // 靠近时把公转停住，轨道就精确了，视觉上也看不出来（此时满屏都是这颗星）。
    // 带回差：<9R 冻结、>14R 解冻，避免在阈值上反复震荡。
    if (!this.orbitHold) this.orbitHold = false
    let nearRel = Infinity
    for (const b of this.solarSystem.bodies) {
      const R = b.dispRadius || b.radius
      const d = this.ship.position.distanceTo(b.holder.position) / Math.max(R, 1)
      if (d < nearRel) nearRel = d
    }
    if (nearRel < 9) this.orbitHold = true
    else if (nearRel > 14) this.orbitHold = false

    if (!this.orbitHold) this.days += (dt * TIME_SCALE) / 86400
    const s = this.ship

    // 输入 → 操纵量
    const k = this.keys
    let pitch = 0, yaw = 0, roll = 0
    // 约定：pitch>0 抬头，yaw>0 左转，roll>0 右滚（与 Ship 的局部角速度轴一致）
    if (k.has('ArrowUp')) pitch += 1
    if (k.has('ArrowDown')) pitch -= 1
    if (k.has('ArrowLeft')) yaw += 1
    if (k.has('ArrowRight')) yaw -= 1

    // 鼠标 → 转向指令（三路输入统一成一条指令，再平滑）
    // 每帧以 document 为准校正一次锁定态：某些浏览器（内嵌 webview / 无头环境）
    // 的 pointerlockchange 会漏发或早于 pointerLockElement 更新，只靠事件会卡死输入
    const lockedNow = document.pointerLockElement === this.canvas
    if (lockedNow !== this.locked) {
      this.locked = lockedNow
      this.state.locked = lockedNow
      if (lockedNow) { this.mouseMode = 'lock'; this.lockFailed = false } else if (this.mouseMode === 'lock') this.mouseMode = 'hover'
    }
    const dragging = this.pointer.right && this.pointer.dragged > 5

    // 关键：按「像素/秒」而不是「每帧像素」给指令。帧率低时一帧位移大，
    // 旧写法会直接顶到满舵再瞬停，手感一顿一顿；归一化后 30fps 与 144fps 一致。
    const dtSafe = Math.max(dt, 1 / 240)
    let cmdYaw = 0
    let cmdPitch = 0
    if (this.locked || dragging) {
      // 取负号：鼠标右移 = 机头右转（+X），鼠标上移 = 抬头。约 900 px/s 到满舵
      cmdYaw = clamp(-(this.pointer.dx / dtSafe) / 900, -1, 1)
      cmdPitch = clamp(-(this.pointer.dy / dtSafe) / 900, -1, 1)
      this.pointer.dx = 0
      this.pointer.dy = 0
    } else if (this.pointer.inside && !this.pointer.uiHover && !this.headingHold) {
      // 悬停兜底：偏离屏幕中心多少就转多快。中心 10% 死区 + 1.35 次幂，
      // 让中心附近更细腻、边缘才给满舵（线性映射在中心太"木"）
      const dz = 0.10
      const curve = (v) => {
        const a = Math.max(0, (Math.abs(v) - dz) / (1 - dz))
        return Math.sign(v) * Math.pow(a, 1.35)
      }
      cmdYaw = -curve(this.pointer.x)
      cmdPitch = -curve(this.pointer.y)
    }
    // 单级平滑：指令 → 操纵量，时间常数约 40ms。旧实现是"Game 追指令 + Ship 追指令"
    // 两级串联，滞后叠到 200ms 以上，鼠标像在拖泥。
    const lk = 1 - Math.exp(-dt * 26)
    this.look.yaw += (cmdYaw - this.look.yaw) * lk
    this.look.pitch += (cmdPitch - this.look.pitch) * lk
    // 停手：指令归零后再加一档衰减，避免残留角速度让准星慢慢漂
    if (Math.abs(cmdYaw) < 1e-3) this.look.yaw *= Math.exp(-dt * 7)
    if (Math.abs(cmdPitch) < 1e-3) this.look.pitch *= Math.exp(-dt * 7)
    // 航向接管期间把残余杆量快速褪掉，否则设完航向船会被上一帧的转向带偏、
    // 触发「玩家主动转向」条件把航向解除了
    if (this.headingHold) {
      this.look.yaw *= Math.exp(-dt * 18)
      this.look.pitch *= Math.exp(-dt * 18)
    }
    yaw = clamp(yaw + this.look.yaw, -1, 1)
    pitch = clamp(pitch + this.look.pitch, -1, 1)

    // Q/E 横滚：轻点 = 一次约 13° 的定角横滚（rollBurst，下方平滑执行）；
    // 按住 = 慢速连续横滚 ≈17°/s。原来按住就是满舵 88°/s，轻点就甩过头。
    roll = (k.has('KeyE') ? 0.20 : 0) - (k.has('KeyQ') ? 0.20 : 0)
    roll = clamp(roll, -1, 1)

    if (k.has('KeyW')) s.throttle = Math.min(1, s.throttle + dt * 0.7)
    if (k.has('KeyS')) s.throttle = Math.max(0, s.throttle - dt * 1.0)
    s.boosting = k.has('ShiftLeft') || k.has('ShiftRight')
    const brake = k.has('KeyX')

    // 跃迁状态机（在飞船物理之前，方便在穿越时冻结运动）
    this.updateWarp(dt)
    this.updateAim()
    const warping = this.warp.phase === 'transit'

    const exposure = 0
    if (!warping) {
      s.update(dt, { pitch, yaw, roll, brake }, { cme: exposure, phantom: this.phantom.intensity })
      // Q/E 定角横滚：在本地 Z 轴上平滑转完剩余角度（与 assist/陀螺状态解耦）
      if (Math.abs(this.rollBurst) > 1e-4) {
        const step = this.rollBurst * (1 - Math.exp(-dt * 7))
        this.rollBurst -= step
        if (Math.abs(this.rollBurst) < 2e-3) this.rollBurst = 0
        s.root.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(ROLL_AXIS, step)).normalize()
      }
    } else {
      s.velocity.set(0, 0, 0)
      this.shakeAmt = Math.max(this.shakeAmt, 0.35)
    }

    // 大气突入：几何判定 + 热流/阻力/结构应力 + 激波与等离子特效
    this.updateAtmosphere(dt, warping)

    // 真实引力：行星按 μ/r² 拽飞船。关掉推进是真的会往下掉，
    // 近地轨道圆速度约 11 u/s、逃逸 15 u/s，全在可玩区间里。
    if (!this.gravVec) this.gravVec = new THREE.Vector3()
    if (!this.frameVec) this.frameVec = new THREE.Vector3()
    if (!this.gravVel) this.gravVel = new THREE.Vector3()
    if (s.alive && !warping) {
      // 局部参考系：贴着行星飞时跟着它一起公转，否则行星一秒钟跑 3e9 单位，
      // 比飞船极速还快，永远追不上（更不可能绕转）。
      // orbitHold（贴近时冻结公转）期间行星本身不动，随动必须归零 ——
      // 否则会拿上一帧残留的行星速度把船平推出去一个行星半径的量级。
      const fk = this.orbitHold ? 0 : this.solarSystem.localFrame(s.position, this.frameVec)
      if (fk > 0.001) s.position.addScaledVector(this.frameVec, dt)

      const g = this.solarSystem.gravityAt(s.position, this.gravVec)
      // 重力单独攒一份"惯性速度"，不写进飞行辅助管的 velocity ——
      // 否则辅助会在半秒内把它刹车到 0，人就永远掉不下去、也绕不起来。
      if (g.total > 2e-3) {
        this.gravVel.addScaledVector(this.gravVec.normalize(), g.total * dt)
        // 上限跟着真实尺度走：地球低轨圆速度 1600 u/s、逃逸 2385 u/s，
        // 老版本按"55 u/s 全宇宙"截断会让任何轨道在几帧内被抹掉。
        if (this.gravVel.length() > CRUISE_MAX_SPEED + 260) {
          this.gravVel.setLength(CRUISE_MAX_SPEED + 260)
        }
      } else {
        this.gravVel.multiplyScalar(Math.max(0, 1 - dt * 1.5))
      }
      // 推杆点火时，推力顺带修正轨道（不然玩家没有脱离引力井的手段）
      if (s.throttle > 0.05) this.gravVel.multiplyScalar(Math.max(0, 1 - dt * 0.8))
      s.position.addScaledVector(this.gravVel, dt)

      // 引力捕获：相对行星的速度低于逃逸速度，就再也跑不掉了。
      // 这里报的是"相对量"（玩家速度 + 惯性 − 随动参考系），不是世界坐标速度。
      let gravInfo = null
      if (g.body) {
        const mu = g.body.mu
        const r = Math.max(1, s.position.distanceTo(g.body.holder.position))
        const vEsc = Math.sqrt(2 * mu / r)
        if (!this._relVel) this._relVel = new THREE.Vector3()
        const rel = this._relVel.copy(s.velocity).add(this.gravVel)
        const sp = rel.length()
        const bound = sp < vEsc * 0.985
        // 远地点：a = 1/(2/r - v²/μ)，取 2a - r
        const inv = 2 / r - (sp * sp) / mu
        const apo = inv > 1e-9 ? (2 / inv - r) / (g.body.dispRadius || g.body.radius) : 99
        gravInfo = {
          a: g.total,
          name: g.body.data.name,
          real: g.body.gReal,
          dist: r / (g.body.dispRadius || g.body.radius),
          bound,
          vEsc,
          apo: Math.max(1, Math.min(99, apo)),
          sp
        }
        if (bound && !this._wasBound) {
          this.alert(`引力捕获 — ${g.body.data.name}。你已经逃不掉了，剩下的只有轨道和点火。`, 'info')
        }
        this._wasBound = bound
      } else {
        this._wasBound = false
      }
      this.state.gravity = gravInfo
    } else {
      this.state.gravity = null
    }

    // 设定航向：自动对准（必须在 ship.update 之后，才能覆盖本帧姿态）
    this.updateHeading(dt, pitch, yaw, warping)

    // 幻象：位置、强度、呼吸
    this.updatePhantom(dt)

    // 全局
    this.sun.update(dt, this.elapsed)
    this.solarSystem.update(this.days, dt)
    // 落轨放在这里：行星位置刚刚定稿，落点和圆轨道速度才是同一瞬间的
    if (this.pendingOrbit) {
      const t = this.pendingOrbit
      this.pendingOrbit = null
      this._insertLowOrbit(t)
      this.orbitHold = true
    }
    // 逼近放大 + LOD + 地面高度：飞船越靠近行星，行星按视觉尺度生长
    this.solarSystem.updateApproach(s.position, dt)
    // 地表层：补丁、植被、天空穹顶（只在低空接管）。
    // 光照方向要跟行星本体一致 —— 行星的太阳在原点，不是跟着飞船的幻象
    this.terrain.update(s.position, this.solarSystem.bodies, this.camera, this.solarSystem.group.position, dt)
    // 贴地时关掉近景碎岩：地表场景里不该飘着几十单位大的陨石
    this.asteroids.suppress = !!this.terrain.active
    this.activity.update(dt, this.elapsed)
    this.station.update(dt, this.elapsed)
    this.mission.update(dt)

    // 第三方空战：随机遭遇（玩家开火后会反过来被针对）
    this.updateSkirmish(dt)
    this.updateWeapon(dt, warping)

    // 航点脉冲
    for (const w of this.waypoints) {
      const p = 1 + Math.sin(this.elapsed * 2.4) * 0.06
      w.ring.scale.setScalar(p)
      w.ring.rotation.z += dt * 0.8
      w.ring2.rotation.z -= dt * 0.5
      w.core.material.opacity = 0.6 + 0.4 * Math.sin(this.elapsed * 3.1)
    }

    // 视角
    this.updateCamera(dt, exposure)

    // 黑洞：引力拖拽 + 视界挡板 + 逐像素光线追踪
    this.updateBlackHole(dt)

    // 银河 / 高速拖尾
    this.galaxy.update(dt, this.elapsed, s.position)

    // 多彩星域：天空底色 + 气云层随位置换味
    this.nebula.update(dt, s.position)
    this.updateSector(dt, s.position)

    // 星表行星系：抵达恒星附近时按 HIP 种子现场生成独特行星与卫星
    this.starSystems.update(dt, s.position)

    // 陨石带：用最近的恒星（或太阳）当主光源，岩石在深空里也有立体感
    const nearStar = this.galaxy._nearest
    const lightPos = (nearStar && nearStar.dist < 14000) ? nearStar.star.pos : this.sun.group.position
    if (!this._astDir) {
      this._astDir = new THREE.Vector3()
      this._astColor = new THREE.Color()
    }
    this._astDir.copy(lightPos).sub(s.position)
    if (this._astDir.lengthSq() < 1e-4) this._astDir.set(0, 1, 0)
    this._astDir.normalize()
    if (nearStar && nearStar.star && nearStar.dist < 14000) this._astColor.setHex(nearStar.star.color)
    else this._astColor.setHex(0xffeccd)
    this.asteroids.update(dt, s.position, this._astDir, this._astColor, s.forward())
    this.updateCollision(dt)

    // 采矿（R 键，需贴近富矿）
    this.updateMining(dt)
    // 炮击碎块回收（贴近自动吸入）
    this.updatePickups()
    const warpK = this.warp.phase === 'transit'
      ? Math.sin(Math.PI * clamp(this.warp.t / WARP_TRANSIT, 0, 1))
      : 0
    this.warpFX.update(dt, this.camera, s.velocity.length(), warpK)
    // 星际尘埃：真空里唯一的"参照物"，速度全靠它读出来
    this.dust.update(dt, s.position, s.velocity, s.forward(), this._sector, warpK, s.boosting && s.throttle > 0.05 ? 1 : 0)

    // 恒星抵达记录：跃迁落地与巡航抵达共用一处，避免重复警报
    const near = this.galaxy._nearest
    this.checkStarArrival(near)

    // 后处理与氛围
    const ph = this.phantom
    this.bloom.strength = 0.42 + ph.intensity * 0.34 + this.state.flash * 0.6
    this.audio.setRoar(0.12 + ph.intensity * 0.42 + (1 - ph.dist / PHANTOM_START_DIST) * 0.22)
    this.audio.setThrust(s.throttle, s.boosting)
    this.state.flash = Math.max(0, this.state.flash - dt * 1.8)

    // 警报计时
    for (let i = this.state.alerts.length - 1; i >= 0; i--) {
      const a = this.state.alerts[i]
      a.ttl -= dt
      if (a.ttl <= 0) this.state.alerts.splice(i, 1)
    }

    // 空间库低频刷新：最近星系 / 本系最近天体（ANN + SQL 过滤，1.2s 一次足够）
    if (this.spatial && this.spatial.ready && this.elapsed > this.nextSpatialUpdate) {
      this.nextSpatialUpdate = this.elapsed + 1.2
      this.refreshSpatial()
    }

    this.pushState(exposure)
  }

  // ── 武器：锁定 + 开火 ──────────────────────────────────────────────────
  // 火控自动锁定机头前方最合适的一架；按住左键（或 L）连发。
  // 弹道会算提前量，但只在 10° 内辅助 —— 偏太多就按机头方向直射，不替玩家转向。
  updateWeapon (dt, warping) {
    const s = this.ship
    const w = this.weapon
    w.cd = Math.max(0, w.cd - dt)
    w.heat = Math.max(0, w.heat - dt * 0.30)   // 炮管自身的热，与船体热负荷分开
    this.hitCd = Math.max(0, this.hitCd - dt)
    this.dmgCd = Math.max(0, this.dmgCd - dt)

    let target = null
    let best = Math.cos(0.52)
    const fwd = s.forward()
    if (this.skirmish && this.skirmish.active) {
      for (const f of this.skirmish.fighters) {
        if (!f.alive) continue
        const to = f.group.position.clone().sub(s.position)
        const d = to.length()
        if (d > 4200) continue
        const dot = to.normalize().dot(fwd)
        if (dot > best) { best = dot; target = f }
      }
    }
    w.target = target
    w.locked = !!target
    w.dist = target ? target.group.position.distanceTo(s.position) : 0

    // 岩石锁定：没有战机目标时，把机头前方最近的那块陨石当靶子
    let rockLock = null
    const a = this.asteroids
    if (!target && a && a.solids && a.solids.length) {
      let bd = 60000
      for (const sol of a.solids) {
        const to = sol.pos.clone().sub(s.position)
        const d = to.length() - sol.r
        if (d > bd || d < 0) continue
        if (to.normalize().dot(fwd) < Math.cos(0.42)) continue
        bd = d
        rockLock = { solid: sol, dist: d }
      }
    }
    w.rock = rockLock ? { dist: rockLock.dist } : null

    w.fired = false
    const firing = !warping && s.alive && (this.pointer.down || this.keys.has('KeyL'))
    if (!firing) return

    if (s.heat > 96 || w.heat > 0.985) {
      if (w.cd <= 0) {
        w.cd = 0.9
        this.alert('炮管过热 — 松手降温', 'warn')
      }
      return
    }
    if (w.cd > 0) return

    w.cd = 0.11
    w.shots++
    // 左右炮交替，炮口挂在机身前侧
    const side = w.shots % 2 === 0 ? 1 : -1
    const off = new THREE.Vector3(side * 1.5, -0.55, -6.5).applyQuaternion(s.root.quaternion)
    const muzzle = s.position.clone().add(off)
    let dir = fwd.clone()
    if (target) {
      const dist = target.group.position.distanceTo(muzzle)
      const lead = target.vel.clone().multiplyScalar(dist / 6200)
      const aim = target.group.position.clone().add(lead).sub(muzzle).normalize()
      if (aim.dot(fwd) > Math.cos(0.18)) dir = aim
    }
    dir.x += (Math.random() - 0.5) * 0.006
    dir.y += (Math.random() - 0.5) * 0.006
    dir.z += (Math.random() - 0.5) * 0.006
    dir.normalize()

    // 有战机就交给空战系统打；没有也照样能开火（弹道是真实飞的）
    if (this.skirmish) {
      if (target) this.skirmish.playerFire(muzzle, dir, 6200, 16)
      else this.skirmish.fireTracer(muzzle, dir, 6200, 16)
    }

    // 陨石：瞬时射线判定，命中扣血、碎裂掉矿
    if (a) {
      const rh = a.rayHit(muzzle, dir, 1800)
      if (rh) {
        const res = a.hitRock(rh, 16)
        if (res && res.destroyed) {
          const nm = res.kind ? res.kind.name : '矿脉'
          this.alert(`陨石击碎 — ${nm}碎块散落，飞近自动回收`, 'info')
          this.audio.blip(196, 0.26, 'sawtooth', 0.045)
          this.flash(0.08)
        } else if (res) {
          this.audio.blip(1240 + Math.random() * 120, 0.03, 'square', 0.018)
        }
      }
    }

    w.heat = Math.min(1, w.heat + 0.042)
    s.heat = Math.min(100, s.heat + 1.1)
    this.shakeAmt = Math.max(this.shakeAmt, 0.06)
    this.state.flash = Math.max(this.state.flash, 0.05)
    this.audio.blip(740 + Math.random() * 140, 0.03, 'square', 0.028)
    w.fired = true
  }

  // ── 岩石撞击 ──────────────────────────────────────────────────────────
  // 陨石带不是布景：撞上去会掉结构、掉速度、烫船头。
  // ── 黑洞：引力、视界挡板、观测状态 ─────────────────────────────────────
  // 引力是真的按 GM/r² 拖拽，越近越狠；挡板放在盘缘之外，
  // 所以永远能看全吸积盘和它自己绕上来的那一圈，而不是一头扎进黑屏里。
  updateBlackHole (dt) {
    const s = this.ship
    const bh = this.blackHole
    if (!s || !bh) return
    const st = bh.update(dt, this.elapsed, this.camera, s.position)
    this.state.bh = st

    if (!s.alive) return
    if (!this._bhDir) this._bhDir = new THREE.Vector3()
    const dir = this._bhDir

    const a = bh.gravity(s.position, dir)
    if (a > 0) s.velocity.addScaledVector(dir, a * dt)

    const away = dir.clone().negate()
    const d = s.position.distanceTo(bh.group.position)
    if (d < bh.barrier) {
      s.position.copy(bh.group.position).addScaledVector(away, bh.barrier)
      const vn = s.velocity.dot(away)
      if (vn < 0) s.velocity.addScaledVector(away, -vn * 1.7)
      s.velocity.multiplyScalar(0.72)
      if (this.bhCd <= 0) {
        this.bhCd = 2.6
        this.shake(0.55, 0.8)
        this.flash(0.10)
        this.alert(`引力弹弓失效 — 距视界 ${(d / bh.rs).toFixed(1)} rs，被推回安全轨道`, 'danger')
      }
    }
    this.bhCd = Math.max(0, (this.bhCd || 0) - dt)
  }

  updateCollision (dt) {
    const s = this.ship
    const a = this.asteroids
    if (!s.alive) return

    // 行星/卫星表面：没有这层挡板，逼近放大后的球体会被飞船直接穿过去，
    // 从内部看就是一个"没有贴图的洞"。现在贴到地表会被弹开并擦出火花。
    const surf = this.solarSystem.surface(s.position, 3.4)
    if (surf) {
      s.position.addScaledVector(surf.normal, surf.depth + 0.4)
      const vn = s.velocity.dot(surf.normal)
      if (vn < 0) s.velocity.addScaledVector(surf.normal, -vn * 1.6)
      s.velocity.multiplyScalar(0.7)
      if (!s.dev && this.hitCd <= 0) {
        this.hitCd = 1.0
        s.hull = Math.max(1, s.hull - 4)
        s.heat = Math.min(100, s.heat + 6)
        this.shake(0.3, 0.5)
        this.audio.alarm()
        this.alert(`${surf.name}地表 — 结构 ${Math.round(s.hull)}% · 拉起`, 'danger')
      }
      return
    }

    if (!a) return
    const hit = a.collide(s.position, 3.4)
    if (!hit) return

    if (s.dev) {
      // 开发者模式：仍然被推开，但不掉结构
      s.position.addScaledVector(hit.normal, hit.depth + 0.5)
      s.velocity.multiplyScalar(0.85)
      return
    }

    const speed = s.velocity.length()
    s.position.addScaledVector(hit.normal, hit.depth + 0.5)
    s.velocity.multiplyScalar(0.55)
    if (speed < 16) return

    const dmg = clamp((speed - 14) * 0.55, 2, 34)
    s.hull = Math.max(1, s.hull - dmg)
    s.heat = Math.min(100, s.heat + dmg * 0.35)
    this.shake(0.35 + Math.min(0.9, dmg * 0.028), 0.8)
    this.flash(0.18)
    if (this.hitCd <= 0) {
      this.hitCd = 1.2
      this.audio.alarm()
      this.alert(`撞击岩石 — 结构 ${Math.round(s.hull)}%`, 'danger')
    }
  }

  updateCamera (dt, exposure) {
    const s = this.ship
    const q = s.root.quaternion

    // 脚下天体占视野的比例：R / d。贴地时接近 1，远在轨道上接近 0。
    let fill = 0
    for (const b of this.solarSystem.bodies) {
      const d = s.position.distanceTo(b.holder.position)
      const R = b.dispRadius || b.radius
      if (d < R * 8) fill = Math.max(fill, R / Math.max(d, R * 0.55))
    }
    const fillK = clamp((fill - 0.22) / 0.5, 0, 1)
    const target = fillK * fillK * (3 - 2 * fillK)
    this.planetFill = (this.planetFill || 0) + (target - (this.planetFill || 0)) * (1 - Math.exp(-dt * 2.6))

    if (this.camMode === 'cockpit') {
      // 驾驶舱视角：隐藏外部船体，避免机壳内表面糊住视野
      s.root.visible = false
      const off = new THREE.Vector3(0, 0.95, -1.1).applyQuaternion(q)
      this.camera.position.copy(s.position).add(off)
      this.camera.quaternion.slerp(q, 1 - Math.exp(-dt * 24))
    } else {
      s.root.visible = true
      // 位置刚性挂在船尾，不做 lerp：位置一旦滞后，船相对相机就在动，
      // 朝向再怎么算也会让船漂出准心。这里相机位置每帧精确等于「船 + 船体系偏移」。
      //
      // 镜头会随「脚下这颗天体占了多少视野」自动后拉：贴在行星表面时拉到 3.6 倍，
      // 飞船在画面里缩成一个点——否则一艘 6 单位长的船配 700 单位半径的行星，
      // 看起来永远像飞机贴着地球仪飞。
      const zoom = 1 + 2.6 * this.planetFill
      const off = new THREE.Vector3(0, 4.0 * zoom * 1.1, 18.5 * zoom).applyQuaternion(q)
      const target = s.position.clone().add(off)
      this.camPos = target
      this.camera.position.copy(target)

      // 视点直接落在船体上。旧实现瞄船头前 9 单位，等于把船压到画面下方；
      // 再用船自身的 up（而非世界 +Y）做基准，横滚时画面跟着倾，但船始终在正中。
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
      const look = s.position.clone()
      const m = new THREE.Matrix4().lookAt(this.camera.position, look, up)
      const qt = new THREE.Quaternion().setFromRotationMatrix(m)
      // 33ms 的跟随只用来吸收单帧姿势噪声，肉眼不会看到船移位
      this.camera.quaternion.slerp(qt, 1 - Math.exp(-dt * 30))
    }

    // 抖动：只抖朝向，不抖位置。位置抖动会让船离开画面中心（视线基准被一起挪走）
    this.shakeAmt *= Math.exp(-dt * 2.2)
    const jitter = this.shakeAmt * 0.45 + exposure * 0.55 + Math.max(0, s.heat - 88) * 0.012
    if (jitter > 0.001) {
      this.camera.rotateX((Math.random() - 0.5) * jitter * 0.012)
      this.camera.rotateY((Math.random() - 0.5) * jitter * 0.012)
      this.camera.rotateZ((Math.random() - 0.5) * jitter * 0.02)
    }
    const cruiseK = s.cruise ? clamp(s.velocity.length() / CRUISE_MAX_SPEED, 0, 1) * 8 : 0
    const warpPush = this.warp.phase === 'transit'
      ? Math.sin(Math.PI * clamp(this.warp.t / WARP_TRANSIT, 0, 1)) * 34
      : this.warp.charge * 3
    this.camera.fov = 58 + cruiseK + warpPush + (s.boosting ? 5 : 0) * (s.throttle > 0.05 ? 1 : 0)
    this.camera.updateProjectionMatrix()

    // 背景星场跟随（避免跃迁后星空"偏心"）；银河系本身保留真实视差
    if (this.starfield) this.starfield.position.copy(s.position)

    // 补光跟随摄影机
    this.fillLight.position.copy(this.camera.position)
    this.fillLight.target.position.copy(s.position)
  }

  // 准星目标：给 HUD 的方括号标记用（屏幕百分比坐标）
  buildAimState () {
    const t = this.aimLock || this.aimTarget
    if (!t) return null
    const pos = t.body ? t.body.holder.position : t.pos
    if (!pos) return null
    const d = pos.distanceTo(this.ship.position)
    const v = pos.clone().project(this.camera)
    const onScreen = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15
    return {
      name: t.name,
      kind: t.kind,
      locked: !!this.aimLock,
      onScreen,
      x: (v.x * 0.5 + 0.5) * 100,
      y: (-v.y * 0.5 + 0.5) * 100,
      distAU: d / AU,
      distLy: d / LY,
      fuel: this.warpCostFor(t, d),
      radiusKm: t.kind === 'planet' ? Math.round(t.radius * KM_PER_UNIT) : 0,
      ly: t.ly || 0
    }
  }

  buildStarMapState () {
    const sm = this.starMap
    if (!sm) return null
    const pack = (t) => {
      if (!t) return null
      // 行星在星图里是夸张坐标（r^0.55），距离读数必须用真实坐标算
      const d = (t.realPos || t.pos).distanceTo(this.ship.position)
      return {
        id: t.id,
        name: t.name,
        kind: t.kind,
        ly: t.ly || 0,
        hip: t.hip || 0,
        // 星表里的距离是压缩后的世界坐标，读数必须用目录值，否则 238 ly 会显示成 0.42 ly
        distLy: t.kind === 'star' && t.ly ? t.ly : d / LY,
        distAU: d / AU,
        fuel: this.warpCostFor(t, d),
        color: '#' + new THREE.Color(t.color || 0x9fd8ff).getHexString(),
        planets: t.kind === 'star'
          ? (this.starSystems.specFor(t) || { planets: [] }).planets.length
          : (t.kind === 'planet' ? 1 : 0),
        visited: t.kind === 'star' ? this.galaxy.visited.has(t.id) : false,
        named: !!t.named,
        mag: t.mag ?? null,
        bv: t.bv ?? null
      }
    }
    const zoomLabel = sm.dist > 4e12
      ? '压缩 ' + (sm.dist / LY).toFixed(1) + ' ly'
      : sm.dist > 1e9
        ? (sm.dist / AU).toFixed(3) + ' AU'
        : Math.round(sm.dist / UNITS_PER_KM).toLocaleString() + ' km'
    return {
      hover: pack(sm.hover),
      selected: pack(sm.selected),
      labels: sm.projectLabels(8),
      zoom: zoomLabel,
      fuel: this.ship.dev ? Infinity : this.ship.fuel
    }
  }

  pushState (exposure) {
    const s = this.ship
    const st = this.state
    st.hull = s.hull
    st.heat = s.heat
    st.fuel = s.fuel
    st.radiation = s.radiation
    st.speed = s.velocity.length()
    st.speedKms = st.speed * KM_PER_UNIT_GAME
    st.throttle = s.throttle
    st.assist = s.assist
    st.boosting = s.boosting
    st.angularSpeed = s.angularSpeed
    st.distAU = s.position.distanceTo(this.sun.group.position) / AU
    st.phantom = this.phantom ? this.phantom.intensity : 0
    st.phantomDist = this.phantom ? this.phantom.dist / AU : 0
    st.cme = exposure
    st.cruise = s.cruise
    st.dev = this.dev
    st.ore = this.state.ore || 0
    st.jumps = this.state.jumps || 0
    st.visited = this.galaxy.visited.size
    st.totalStars = this.galaxy.allStars().length
    st.mapMode = this.mapMode
    st.mouseMode = this.mouseMode
    st.lockFailed = this.lockFailed
    st.aim = this.buildAimState()
    if (this.starMap && this.starMap.open) st.starMap = this.buildStarMapState()
    st.heading = this.heading
      ? {
          name: this.heading.name,
          hip: this.heading.hip,
          ly: this.heading.ly,
          distLy: worldToLy(this.heading.pos.distanceTo(s.position)),
          aligned: s.forward().dot(this.heading.pos.clone().sub(s.position).normalize()) > 0.985
        }
      : null

    const near = this.galaxy._nearest || this.galaxy.nearest(s.position)
    st.nearestStar = near.star
      ? {
          name: near.star.name,
          ly: worldToLy(near.dist),          // 真实光年（压缩标尺的逆运算）
          realLy: near.star.ly,              // 该星距太阳的真实距离
          hip: near.star.hip,
          color: '#' + new THREE.Color(near.star.color).getHexString()
        }
      : null

    // 行星 / 地表读数：只报最近的一颗，HUD 里显示高度、LOD 档与地表类型
    let bestBody = null
    let bd = Infinity
    for (const b of this.solarSystem.bodies) {
      const d = s.position.distanceTo(b.holder.position)
      if (d < bd) { bd = d; bestBody = b }
    }
    if (bestBody) {
      const R = bestBody.dispRadius
      const alt = bd - (bestBody.groundR || R)
      st.ground = {
        name: bestBody.data.name,
        alt: Math.max(0, alt),
        altR: alt / R,
        lod: bestBody.lod,
        tris: [2304, 9728, 36864, 84480][bestBody.lod] || 0,
        land: !!bestBody.terrainCfg,
        sea: !!(bestBody.terrainCfg && bestBody.terrainCfg.sea > -9),
        life: !!(bestBody.terrainCfg && bestBody.terrainCfg.life > 0.05)
      }
    } else {
      st.ground = null
    }

    const wState = this.warp
    st.warp = {
      phase: wState.phase,
      charge: wState.charge,
      cooldown: wState.cooldown,
      target: wState.target ? wState.target.name : '',
      targetHip: wState.target && wState.target.hip ? 'HIP ' + wState.target.hip : '',
      targetSky: wState.target
        ? (typeof wState.target.ra === 'number'
            ? `RA ${wState.target.ra.toFixed(2)}° · Dec ${wState.target.dec >= 0 ? '+' : ''}${wState.target.dec.toFixed(2)}°`
            : (wState.target.kind === 'planet' ? '近地轨道投送' : ''))
        : '',
      targetRealLy: wState.target && wState.target.ly ? wState.target.ly : 0,
      targetLy: wState.target ? worldToLy(wState.target.pos.distanceTo(s.position)) : 0,
      range: worldToLy(WARP_RANGE),
      ready: this.ship.dev || this.ship.fuel >= WARP_FUEL_COST
    }

    // 速度矢量投影
    if (s.velocity.length() > 1.5) {
      const p = s.position.clone().add(s.velocity.clone().normalize().multiplyScalar(130))
      const v = p.project(this.camera)
      st.velScreen = {
        x: clamp((v.x * 0.5 + 0.5) * 100, 2, 98),
        y: clamp((-v.y * 0.5 + 0.5) * 100, 2, 98),
        ok: v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2
      }
    } else {
      st.velScreen = null
    }
    st.velocity = { x: s.velocity.x, y: s.velocity.y, z: s.velocity.z }
    st.position = { x: s.position.x, y: s.position.y, z: s.position.z }
    st.facing = s.forward()
    st.missionDays = this.days
    st.boosting = s.boosting

    // 屏幕标记
    const w = window.innerWidth
    const h = window.innerHeight
    const markers = []
    for (const wp of this.waypoints) {
      const v = wp.group.position.clone().project(this.camera)
      const behind = v.z > 1
      let x = (v.x * 0.5 + 0.5) * 100
      let y = (-v.y * 0.5 + 0.5) * 100
      let edge = false
      if (behind) { x = 100 - x; y = 100 - y }
      if (x < 3 || x > 97 || y < 4 || y > 96 || behind) {
        edge = true
        x = clamp(x, 4, 96)
        y = clamp(y, 6, 94)
      }
      markers.push({
        id: wp.id,
        label: wp.label,
        x, y,
        edge,
        dist: this.ship.position.distanceTo(wp.group.position) / AU,
        color: '#' + new THREE.Color(wp.color).getHexString()
      })
    }

    // 交火标记（第三方空战的中心）
    st.skirmish = this.skirmish ? this.skirmish.snapshot(s.position) : { active: false }
    st.weapon = {
      locked: this.weapon.locked,
      dist: this.weapon.dist / 1000,
      shots: this.weapon.shots,
      salvage: this.salvageCount,
      heat: this.weapon.heat * 100,
      rock: this.weapon.rock,
      hasSkirmish: !!(this.skirmish && this.skirmish.active)
    }
    if (st.skirmish.active) {
      const p = this.skirmish.center
      const v = p.clone().project(this.camera)
      const behind = v.z > 1
      let x = (v.x * 0.5 + 0.5) * 100
      let y = (-v.y * 0.5 + 0.5) * 100
      let edge = false
      if (behind) { x = 100 - x; y = 100 - y }
      if (x < 3 || x > 97 || y < 4 || y > 96 || behind) {
        edge = true
        x = clamp(x, 4, 96)
        y = clamp(y, 6, 94)
      }
      markers.push({
        id: 9001,
        label: st.skirmish.kills > 0 ? `交火 · 已毁 ${st.skirmish.kills}` : '不明交火',
        x, y,
        edge,
        dist: this.ship.position.distanceTo(p) / AU,
        color: '#ff9a4d'
      })
    }
    st.markers = markers

    // 空间向量库（LanceDB）：库统计 + 最近星系 + 本系最近天体 + 最近一次扫描
    if (this.spatial) {
      const sp = this.spatial.snapshot()
      const view = this.spatialView || {}
      st.spatial = {
        ...sp,
        nearest: view.systems || [],
        localBodies: view.bodies || [],
        viewError: view.error || null
      }
    } else {
      st.spatial = null
    }

    // GPU：档位 / 实际渲染器 / 动态分辨率 / 帧时间
    st.gpu = this.gpu ? this.gpu.snapshot() : null

    // 星图（低频更新）
    if (this.elapsed > this.nextMapUpdate) {
      this.nextMapUpdate = this.elapsed + 0.25
      const snap = this.solarSystem.snapshot(this.ship.position, this.sun.group.position)
      snap.mode = this.mapMode
      if (this.mapMode === 'galaxy') {
        snap.galaxy = this.galaxy.snapshot(this.ship.position, this.warp.target)
        if (this.heading) {
          snap.galaxy.heading = {
            x: this.heading.pos.x, z: this.heading.pos.z, name: this.heading.name
          }
        }
      }
      st.orbitMap = snap
      st.mapT = this.elapsed
      st.starSystem = this.starSystems.snapshot(this.ship.position)
    }
  }
}

