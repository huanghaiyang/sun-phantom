import * as THREE from 'three'
import { AU, LY, UNITS_PER_KM } from './constants.js'
import { worldToLy } from './sky.js'

/**
 * 银河天体空间索引（客户端）
 *
 * 十万条量级的天体（1 万颗恒星 + 每颗星 2~6 颗行星 + 卫星 + 太阳系 + 黑洞 + 星云）
 * 不再只活在数组里：一次编目后写进 Node 端的 LanceDB（列存 + ANN），
 * 之后所有"最近的…""带环的…""可着陆的…"都是数据库查询，而不是 10 万次距离平方。
 *
 * 两级坐标：
 *   systems 表的 vector = 银河坐标系里的绝对位置（找最近恒星）
 *   bodies  表的 vector = 相对母恒星的局地位置（找"这个星系里最近的那颗"）
 * 银河尺度差 13 个数量级，混在一个 float32 向量里行星会被量化成同一个点，
 * 所以分成两张表两级查询 —— 查询计划是"先 ANN 找星系，再在星系内 ANN 找天体"。
 *
 * 没有中间件（`vite build` 产物 / 纯静态托管）时自动降级为内存线性检索，
 * 接口形状不变，只是 `mode` 变成 `local`。
 */

const API = '/api/spatial'
const CATALOG_VERSION = 3
const TIMEOUT = 3000

export const SCAN_PRESETS = [
  { id: 'systems', label: '最近恒星系', systems: '', bodies: '', list: 6 },
  { id: 'gas', label: '气态巨行星', systems: 'gas > 0', bodies: 'gas = true' },
  { id: 'ring', label: '带环行星', systems: 'ring > 0', bodies: 'ring = true' },
  { id: 'land', label: '可着陆岩质行星', systems: 'land > 0', bodies: "land = true" },
  { id: 'ice', label: '冰质世界', systems: 'ice > 0', bodies: 'ice > 0.55' },
  { id: 'blackhole', label: '银心黑洞', systems: null, bodies: "kind = 'blackhole'", galaxyLevel: true },
  { id: 'nebula', label: '星云', systems: null, bodies: "kind = 'nebula'", galaxyLevel: true }
]

/** 本地降级用：只解析我们自己会发出的谓词（`a > 1` / `a = 'x'` / AND 连接） */
function compileWhere (where) {
  if (!where) return () => true
  const parts = String(where).split(/\s+AND\s+/i).map((p) => p.trim()).filter(Boolean)
  const tests = parts.map((p) => {
    const m = p.match(/^([a-z_]+)\s*(=|>|<)\s*(.+)$/i)
    if (!m) return () => true
    const [, field, op, raw] = m
    const value = raw.trim().replace(/^'|'$/g, '')
    const num = Number(value)
    const isNum = value !== '' && Number.isFinite(num)
    return (row) => {
      const v = row[field]
      if (op === '=') return isNum ? v === num : String(v) === value
      if (op === '>') return Number(v) > num
      if (op === '<') return Number(v) < num
      return true
    }
  })
  return (row) => tests.every((t) => t(row))
}

function dist2 (a, b) {
  const dx = a.x - b[0]
  const dy = a.y - b[1]
  const dz = a.z - b[2]
  return dx * dx + dy * dy + dz * dz
}

export class SpatialIndex {
  constructor () {
    this.mode = 'local'          // lancedb | local
    this.engine = '内存线性扫描'
    this.ready = false
    this.busy = false
    this.error = null
    this.cached = false
    this.signature = null
    this.serverSignature = null
    this.counts = { systems: 0, bodies: 0 }
    this.kinds = null
    this.facets = null
    this.ingestMs = 0
    this.lastQueryMs = 0
    this.lastQueryAt = 0
    this.scan = null             // 最近一次深空扫描结果
    this.scanIndex = 0
    this._systems = []
    this._bodies = []
    this._starById = new Map()
    this._probing = null
    this._stats = null
  }

  // ── HTTP ────────────────────────────────────────────────────────────────
  async _fetch (path, opts = {}) {
    // 入库要写五万多行（含建索引），3 秒根本不够；查询才是毫秒级
    const timeout = opts.timeout || TIMEOUT
    const { timeout: _t, ...rest } = opts
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeout)
    try {
      const res = await fetch(API + path, { ...rest, signal: ctl.signal })
      if (!res.ok) {
        // 把服务端的原因带出来：中间件报错时只给 HTTP 500 会完全查不到问题
        const detail = await res.text().catch(() => '')
        throw new Error('HTTP ' + res.status + (detail ? ' · ' + detail.slice(0, 180) : ''))
      }
      const json = await res.json()
      if (!json.ok) throw new Error(json.error || 'query failed')
      return json
    } finally {
      clearTimeout(timer)
    }
  }

  _post (path, body, timeout) {
    return this._fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeout
    })
  }

  async probe () {
    if (this._probing) return this._probing
    this._probing = (async () => {
      try {
        const s = await this._fetch('/stats')
        this._stats = s
        this.mode = 'lancedb'
        this.engine = 'LanceDB'
        // 注意：别把服务端签名写回 this.signature —— 那是本次编目的签名，
        // 被 null 覆盖后入库会被判成"每次都不一样"，十万条白写一遍
        this.serverSignature = s.signature
        this.ingestMs = s.ingestMs || 0
        return s
      } catch (e) {
        this.mode = 'local'
        this.engine = '内存线性扫描'
        this.error = e.name === 'AbortError' ? '中间件未响应（离线模式）' : e.message
        return null
      }
    })()
    return this._probing
  }

  // ── 编目：把整个银河的天体摊平成两张表 ─────────────────────────────────
  buildCatalog (galaxy, starSystems, extras = {}) {
    const systems = []
    const bodies = []
    const stars = galaxy.allStars()
    this._starById.clear()

    for (const s of stars) {
      this._starById.set(s.id, s)
      const spec = starSystems.specFor(s)
      const planets = (spec && spec.planets) || []
      let gas = 0, ring = 0, land = 0, ice = 0, moons = 0

      for (let i = 0; i < planets.length; i++) {
        const p = planets[i]
        if (p.gas) gas++
        if (p.ring) ring++
        if (p.type === 'rock' || p.type === 'ice') land++
        if (p.ice > 0.55 || p.type === 'ice') ice++
        moons += p.moons.length

        // 局地位置：按相位取一条轨道方向（只为"该天体在星系的哪个方位"服务）
        const dir = new THREE.Vector3(Math.cos(p.phase), Math.sin(p.phase) * p.inc * 0.5, Math.sin(p.phase))
        if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0)
        dir.normalize().multiplyScalar(p.orbit)
        bodies.push({
          id: `${s.id}_p${i}`,
          name: p.name,
          system_id: s.id,
          system_name: s.name,
          kind: 'planet',
          type: p.type,
          vector: [dir.x, dir.y, dir.z],
          radius_km: Math.round(p.radius * 80),
          orbit_au: +(p.orbit / 1200).toFixed(3),
          moons: p.moons.length,
          ring: !!p.ring,
          gas: !!p.gas,
          ice: +(p.ice || 0).toFixed(2),
          land: p.type === 'rock' || p.type === 'ice',
          visited: false
        })

        for (let k = 0; k < p.moons.length; k++) {
          const m = p.moons[k]
          const ma = m.phase
          bodies.push({
            id: `${s.id}_p${i}_m${k}`,
            name: `${p.name} ${k + 1}`,
            system_id: s.id,
            system_name: s.name,
            kind: 'moon',
            type: 'moon',
            vector: [
              dir.x + Math.cos(ma) * m.orbit,
              dir.y + Math.sin(ma) * m.orbit * Math.sin(m.inc || 0),
              dir.z + Math.sin(ma) * m.orbit
            ],
            radius_km: Math.max(1, Math.round(m.radius * 80)),
            orbit_au: +(m.orbit / 1200).toFixed(4),
            moons: 0,
            ring: false,
            gas: false,
            ice: 1,
            land: false,
            visited: false
          })
        }
      }

      systems.push({
        id: s.id,
        name: s.name,
        hip: s.hip || 0,
        kind: 'star',
        vector: [s.pos.x, s.pos.y, s.pos.z],
        ly: s.ly || 0,
        mag: s.mag ?? 0,
        bv: s.bv ?? 0.6,
        color: '#' + new THREE.Color(s.color).getHexString(),
        visited: galaxy.visited.has(s.id),
        planets: planets.length,
        gas,
        ring,
        land,
        ice,
        moons
      })
    }

    // 太阳系：天体位置按"相对太阳"存（太阳在原点）
    const sun = extras.sunPos || new THREE.Vector3()
    const sol = extras.solarSystem
    if (sol) {
      bodies.push({
        id: 'sol_sun', name: '太阳（幻象）', system_id: 'sol', system_name: '太阳系',
        kind: 'star', type: 'G2V', vector: [0, 0, 0], radius_km: 696340,
        orbit_au: 0, moons: 0, ring: false, gas: true, ice: 0, land: false, visited: true
      })
      for (const b of sol.bodies) {
        const p = b.data
        const wp = b.holder.position.clone().sub(sun)
        bodies.push({
          id: 'sol_' + p.id,
          name: p.name,
          system_id: 'sol',
          system_name: '太阳系',
          kind: 'solar',
          type: p.id,
          vector: [wp.x, wp.y, wp.z],
          radius_km: Math.round(p.radiusKm),
          orbit_au: +p.a.toFixed(3),
          moons: p.id === 'earth' ? 1 : 0,
          ring: !!p.ring,
          gas: p.radiusKm > 20000,
          ice: p.id === 'uranus' || p.id === 'neptune' ? 1 : 0,
          land: true,
          visited: true
        })
      }
    }

    // 银河级地物：黑洞 / 星云 / 中继站，坐标是绝对位置（原点即星系中心）
    if (extras.blackHole) {
      const bp = extras.blackHole.group.position
      bodies.push({
        id: 'bh_sgra', name: '人马座 A*', system_id: 'galaxy', system_name: '银心',
        kind: 'blackhole', type: 'SMBH', vector: [bp.x, bp.y, bp.z],
        radius_km: Math.round(extras.blackHole.rs / UNITS_PER_KM),
        orbit_au: 0, moons: 0, ring: true, gas: false, ice: 0, land: false, visited: false
      })
    }
    if (extras.nebula) {
      extras.nebula.sprites.forEach((sp, i) => {
        if (i >= 24) return
        const wp = sp.position.clone().add(extras.nebula.group.position)
        bodies.push({
          id: 'neb_' + i, name: '星云团 ' + (i + 1), system_id: 'galaxy', system_name: '星际介质',
          kind: 'nebula', type: 'HII', vector: [wp.x, wp.y, wp.z],
          radius_km: 0, orbit_au: 0, moons: 0, ring: false, gas: true, ice: 0, land: false, visited: false
        })
      })
    }
    if (extras.stationPos) {
      bodies.push({
        id: 'relay_0', name: '中继站', system_id: 'galaxy', system_name: '航线',
        kind: 'station', type: 'relay', vector: [extras.stationPos.x, extras.stationPos.y, extras.stationPos.z],
        radius_km: 0, orbit_au: 0, moons: 0, ring: false, gas: false, ice: 0, land: false, visited: false
      })
    }

    return { systems, bodies, kinds: ['star', 'planet', 'moon', 'solar', 'blackhole', 'nebula', 'station'] }
  }

  /** 编目 + 入库（服务端按 signature 命中缓存，十万条不会每次启动重写） */
  async ensureCatalog (galaxy, starSystems, extras) {
    const t0 = performance.now()
    const { systems, bodies, kinds } = this.buildCatalog(galaxy, starSystems, extras)
    this._systems = systems
    this._bodies = bodies
    this.kinds = kinds
    this.counts = { systems: systems.length, bodies: bodies.length }
    this.signature = `v${CATALOG_VERSION}:${systems.length}:${bodies.length}`
    this.buildMs = Math.round(performance.now() - t0)

    const stats = await this.probe()
    if (this.mode === 'local') {
      this.ready = true
      return { mode: 'local', counts: this.counts, buildMs: this.buildMs }
    }

    if (stats && stats.signature === this.signature && (stats.counts.systems || 0) === systems.length) {
      this.cached = true
      this.ready = true
      this.counts = { systems: stats.counts.systems, bodies: stats.counts.bodies }
      this.ingestMs = stats.ingestMs || this.buildMs
      this.refreshFacets()
      return { mode: 'lancedb', cached: true, counts: this.counts }
    }

    const t1 = performance.now()
    const res = await this._post('/ingest', {
      signature: this.signature, systems, bodies, kinds
    }, 180000)
    this.counts = { systems: res.systems, bodies: res.bodies }
    this.serverSignature = this.signature
    this.ingestMs = Math.round(performance.now() - t1)
    this.cached = !!res.cached
    this.ready = true
    this.refreshFacets()
    return { mode: 'lancedb', cached: this.cached, counts: this.counts, ingestMs: this.ingestMs }
  }

  // ── 查询 ────────────────────────────────────────────────────────────────
  async nearestSystems (pos, k = 6, where) {
    const vec = [pos.x, pos.y, pos.z]
    if (this.mode === 'lancedb') {
      const r = await this._post('/nearest', { table: 'systems', vector: vec, k, where })
      this.lastQueryMs = r.ms
      this.lastQueryAt = performance.now()
      return r.rows.map((row) => ({ ...row, distance: row.distance }))
    }
    const test = compileWhere(where)
    const rows = []
    for (const s of this._systems) {
      if (!test(s)) continue
      rows.push({ ...s, distance: Math.sqrt(dist2(pos, s.vector)) })
    }
    rows.sort((a, b) => a.distance - b.distance)
    this.lastQueryMs = 0
    return rows.slice(0, k)
  }

  async nearestBodies (localPos, systemId, k = 5, where) {
    const vec = [localPos.x, localPos.y, localPos.z]
    const clause = `system_id = '${systemId}'` + (where ? ` AND ${where}` : '')
    if (this.mode === 'lancedb') {
      const r = await this._post('/nearest', { table: 'bodies', vector: vec, k, where: clause })
      this.lastQueryMs = r.ms
      this.lastQueryAt = performance.now()
      return r.rows
    }
    const test = compileWhere(clause)
    const rows = []
    for (const b of this._bodies) {
      if (!test(b)) continue
      rows.push({ ...b, distance: Math.sqrt(dist2(localPos, b.vector)) })
    }
    rows.sort((a, b) => a.distance - b.distance)
    return rows.slice(0, k)
  }

  async refreshFacets () {
    if (this.mode !== 'lancedb') return
    try {
      this.facets = await this._fetch('/facets')
    } catch (e) {
      /* 统计失败不影响玩法 */
    }
  }

  /** 玩家跃迁抵达后，把库里那颗星的 visited 置真（库与游戏进度保持一致） */
  async markVisited (starId) {
    const s = this._systems.find((r) => r.id === starId)
    if (s) s.visited = true
    if (this.mode !== 'lancedb') return
    try {
      await this._post('/update', { table: 'systems', id: starId, values: { visited: true } })
    } catch (e) {
      /* 离线时忽略 */
    }
  }

  /**
   * 深空扫描。
   * 行星级预设先查"当前所在星系"（局地坐标，距离精确到单位），没命中再走全银河：
   * 先在 systems 表做带过滤的 ANN 找最近的满足条件的星系，再进 bodies 表取具体天体。
   * 单表做不到"最近的有气态巨行星的星系"，两级查询才是这个库的用法。
   */
  async scanPreset (preset, shipPos, ctx) {
    if (!preset) return null
    const t0 = performance.now()
    // ms 只累加服务端报的查询耗时：wall time 里混着软件渲染的帧阻塞，不是库的开销
    let dbMs = 0
    if (preset.id === 'systems') {
      const rows = await this.nearestSystems(shipPos, preset.list || 6)
      dbMs += this.lastQueryMs
      this.scan = {
        preset, kind: 'systems', ms: dbMs, wall: Math.round(performance.now() - t0),
        rows: rows.map((r) => ({
          id: r.id, name: r.name, distance: r.distance, ly: worldToLy(r.distance),
          visited: r.visited, planets: r.planets, color: r.color
        }))
      }
      return this.scan
    }

    if (preset.galaxyLevel) {
      const rows = await this.nearestBodies(shipPos, 'galaxy', 3, preset.bodies)
      dbMs += this.lastQueryMs
      this.scan = {
        preset, kind: 'galaxy', ms: dbMs, wall: Math.round(performance.now() - t0),
        target: rows[0]
          ? { id: rows[0].id, name: rows[0].name, kind: rows[0].kind, distance: rows[0].distance, system: rows[0].system_name, local: true }
          : null,
        rows: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, distance: r.distance }))
      }
      return this.scan
    }

    // 行星级预设只在行星里找：卫星的 ice 也是 1，不排除掉会扫出"天狼 b 1"这种卫星。
    // 太阳系的天体 kind 是 solar（它们是真实尺度的另一套），一并算行星级目标。
    const bodyWhere = "(kind = 'planet' OR kind = 'solar')" + (preset.bodies ? ' AND ' + preset.bodies : '')

    // 1) 当前星系优先（太阳系 / 已抵达的恒星系）
    if (ctx && ctx.systemId) {
      const local = await this.nearestBodies(ctx.localPos, ctx.systemId, 3, bodyWhere)
      dbMs += this.lastQueryMs
      if (local.length) {
        const b = local[0]
        this.scan = {
          preset,
          kind: 'body',
          ms: dbMs,
          wall: Math.round(performance.now() - t0),
          target: {
            id: b.id, name: b.name, kind: b.kind, type: b.type,
            starId: ctx.systemId,
            starName: ctx.systemName || ctx.systemId,
            distance: b.distance,
            ly: 0,
            local: true,
            radiusKm: b.radius_km,
            systemDistance: b.distance
          },
          rows: local.map((r) => ({ id: r.id, name: r.name, kind: r.kind, type: r.type, distance: r.distance }))
        }
        return this.scan
      }
    }

    // 2) 全银河两级查询
    const sysRows = await this.nearestSystems(shipPos, 3, preset.systems)
    dbMs += this.lastQueryMs
    if (!sysRows.length) {
      this.scan = { preset, kind: 'body', target: null, rows: [], ms: dbMs, wall: Math.round(performance.now() - t0) }
      return this.scan
    }
    const star = sysRows[0]
    const starPos = new THREE.Vector3(star.vector[0], star.vector[1], star.vector[2])
    const localPos = shipPos.clone().sub(starPos)
    const bodyRows = await this.nearestBodies(localPos, star.id, 3, bodyWhere)
    dbMs += this.lastQueryMs
    const best = bodyRows[0]
    this.scan = {
      preset,
      kind: 'body',
      ms: dbMs,
      wall: Math.round(performance.now() - t0),
      target: {
        id: best ? best.id : star.id,
        name: best ? best.name : star.name,
        kind: best ? best.kind : 'star',
        type: best ? best.type : 'star',
        starId: star.id,
        starName: star.name,
        starPos: [starPos.x, starPos.y, starPos.z],
        distance: star.distance,
        ly: worldToLy(star.distance),
        local: false,
        radiusKm: best ? best.radius_km : 0,
        systemDistance: best ? best.distance : 0
      },
      rows: bodyRows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, type: r.type, distance: r.distance }))
    }
    return this.scan
  }

  get starById () { return this._starById }

  snapshot () {
    return {
      engine: this.engine,
      mode: this.mode,
      ready: this.ready,
      cached: this.cached,
      error: this.error,
      systems: this.counts.systems,
      bodies: this.counts.bodies,
      kinds: this.kinds,
      facets: this.facets,
      ingestMs: this.ingestMs,
      buildMs: this.buildMs || 0,
      queryMs: this.lastQueryMs,
      scan: this.scan
        ? {
            label: this.scan.preset ? this.scan.preset.label : '',
            ms: this.scan.ms,
            target: this.scan.target || null,
            rows: this.scan.rows ? this.scan.rows.slice(0, 5) : [],
            kind: this.scan.kind
          }
        : null
    }
  }
}

export { AU, LY }