/**
 * 银河天体空间向量库（LanceDB）
 *
 * 为什么要有这个东西：
 * 游戏里能抵达的天体已经不止太阳系 —— 22 颗具名恒星 + 10002 颗 Hipparcos 星，
 * 每颗星还有 2~6 颗行星、若干卫星，合计十万条量级。以前这些数据只活在
 * 浏览器的数组里，"找最近的气态巨行星""按类型统计全银河"只能线性扫。
 *
 * 这里用开源嵌入式向量数据库 LanceDB（Apache-2.0，列存 + ANN 索引）把它们
 * 编成两张表：
 *   systems  —— 每颗恒星一行，vector = 银河坐标系下的绝对位置
 *   bodies   —— 行星 / 卫星 / 太阳系天体 / 黑洞 / 星云，vector = 相对母恒星的局地位置
 *
 * 两级坐标是有意的：银河尺度差 13 个数量级，把 9000 单位宽的行星系和 1.5 光年的
 * 星距塞进同一个 float32 向量里，行星会被量化到同一个点上。所以"找最近的恒星"
 * 查 systems，"找本系最近的行星/矿体"查 bodies + system_id 过滤。
 *
 * 这个模块只在 Node 端跑（Vite dev / preview 中间件），不进浏览器包。
 */
import * as lancedb from '@lancedb/lancedb'
import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = process.env.SUN_PHANTOM_ROOT || process.cwd()
const DB_DIR = path.join(ROOT, '.spatial-db')
const META = path.join(DB_DIR, 'meta.json')

let db = null
let meta = null
const tables = new Map()

/** 只允许简单的 SQL 谓词，挡住分号 / 注释这类拼接口子（本地开发也照规矩来） */
function safeWhere (where) {
  if (!where) return undefined
  const s = String(where)
  if (s.length > 400) throw new Error('where 过长')
  if (!/^[\w\s.='<>!()%,+\-:]*$/.test(s)) throw new Error('where 含非法字符')
  return s
}

async function open () {
  if (db) return db
  await fs.mkdir(DB_DIR, { recursive: true })
  db = await lancedb.connect(DB_DIR)
  try {
    meta = JSON.parse(await fs.readFile(META, 'utf8'))
  } catch (e) {
    meta = null
  }
  return db
}

async function table (name) {
  if (tables.has(name)) return tables.get(name)
  await open()
  const names = await db.tableNames()
  if (!names.includes(name)) return null
  const t = await db.openTable(name)
  tables.set(name, t)
  return t
}

function vec3 (v) {
  if (!Array.isArray(v) || v.length < 3) throw new Error('vector 必须是长度 3 的数组')
  return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0]
}

/** 建表：数据量在十万级，一次性写入比分批 merge 简单也快 */
async function replaceTable (name, rows) {
  await open()
  const names = await db.tableNames()
  if (names.includes(name)) {
    await db.dropTable(name)
    tables.delete(name)
  }
  if (!rows || !rows.length) return 0
  const t = await db.createTable(name, rows)
  tables.set(name, t)
  return rows.length
}

export async function stats () {
  await open()
  const names = await db.tableNames()
  const counts = {}
  for (const n of names) {
    const t = await table(n)
    counts[n] = t ? await t.countRows() : 0
  }
  return {
    ok: true,
    engine: 'lancedb',
    dir: DB_DIR,
    signature: meta ? meta.signature : null,
    builtAt: meta ? meta.builtAt : null,
    ingestMs: meta ? meta.ingestMs : 0,
    counts,
    kinds: meta ? meta.kinds : null
  }
}

/**
 * 全量入库。signature 一致且两张表都在时直接命中缓存 ——
 * 十万条记录每次启动重写一遍没有必要。
 */
export async function ingest ({ signature, systems, bodies, kinds }) {
  await open()
  // 半成品目录（星表还没拉完时的 22 颗命名星）不许覆盖已建好的全量库
  if (!Array.isArray(systems) || systems.length < 500) {
    throw new Error(`拒收不完整编目：systems=${systems ? systems.length : 0}（至少 500 才能覆盖全量库）`)
  }
  const t0 = Date.now()
  const have = await db.tableNames()
  if (meta && meta.signature === signature && have.includes('systems') && have.includes('bodies')) {
    const s = await table('systems')
    const b = await table('bodies')
    return {
      ok: true,
      cached: true,
      systems: s ? await s.countRows() : 0,
      bodies: b ? await b.countRows() : 0,
      ms: Date.now() - t0
    }
  }

  const sys = (systems || []).map((r) => ({
    ...r,
    vector: vec3(r.vector),
    visited: !!r.visited
  }))
  const bod = (bodies || []).map((r) => ({
    ...r,
    vector: vec3(r.vector),
    visited: !!r.visited,
    ring: !!r.ring,
    gas: !!r.gas
  }))

  const ns = await replaceTable('systems', sys)
  const nb = await replaceTable('bodies', bod)
  const ms = Date.now() - t0
  meta = { signature, builtAt: new Date().toISOString(), ingestMs: ms, kinds: kinds || null, systems: ns, bodies: nb }
  await fs.writeFile(META, JSON.stringify(meta, null, 2), 'utf8')
  return { ok: true, cached: false, systems: ns, bodies: nb, ms }
}

export async function nearest ({ table: name, vector, k = 8, where }) {
  const t = await table(name)
  if (!t) return { ok: false, error: 'table not found: ' + name }
  const t0 = Date.now()
  let q = t.search(vec3(vector), 'vector').limit(Math.max(1, Math.min(64, k | 0)))
  const w = safeWhere(where)
  if (w) q = q.where(w)
  const rows = await q.toArray()
  return {
    ok: true,
    ms: Date.now() - t0,
    rows: rows.map((r) => ({
      ...r,
      // vector 留着：客户端要用星系坐标算"星系内天体的绝对位置"
      distance: Math.sqrt(Math.max(0, r._distance || 0))
    }))
  }
}

/** 单行更新（跃迁抵达后把 visited 置真，库里的探访进度和游戏内一致） */
export async function update ({ table: name, id, values }) {
  const t = await table(name)
  if (!t) return { ok: false, error: 'table not found: ' + name }
  const patch = {}
  for (const [key, v] of Object.entries(values || {})) {
    if (!/^[a-z_]+$/.test(key)) throw new Error('非法字段 ' + key)
    patch[key] = typeof v === 'boolean' ? v : Number.isFinite(v) ? v : String(v)
  }
  if (!Object.keys(patch).length) return { ok: false, error: 'empty values' }
  await t.update({ where: `id = '${String(id).replace(/'/g, "''")}'`, values: patch })
  return { ok: true }
}

/** 全库分类统计：这是"银河里不只有太阳系"最直接的证据 */
export async function facets () {
  const t = await table('bodies')
  if (!t) return { ok: false, error: 'table not found: bodies' }
  const kinds = (meta && meta.kinds) || ['planet', 'moon', 'solar', 'blackhole', 'nebula', 'station', 'star']
  const counts = {}
  for (const k of kinds) counts[k] = await t.countRows(`kind = '${k}'`)
  const sys = await table('systems')
  const systems = sys ? await sys.countRows() : 0
  const visited = sys ? await sys.countRows('visited = true') : 0
  return { ok: true, counts, systems, visited }
}

export { DB_DIR }