// 从 NASA HEASARC 拉真实恒星表（Hipparcos 主表）并落成游戏用的紧凑 JSON。
// 输出：public/data/hipparcos.json
//   { source, query, fetched, count, fields: [ra,dec,distLy,vmag,bv,hip], stars: [[...], ...] }
// 运行：node tools/fetch-stars.mjs   （需要能访问 heasarc.gsfc.nasa.gov）
import https from 'https'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'public', 'data', 'hipparcos.json')

const COLS = ['ra_deg', 'dec_deg', 'parallax', 'vmag', 'bv_color', 'hip_number']
const QUERY = `SELECT TOP 10000 ${COLS.join(', ')} FROM hipparcos `
  + 'WHERE parallax > 3.2 AND vmag < 9.0 ORDER BY vmag ASC'

const ENDPOINT = 'https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync'

function get (url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 120000 }, (res) => {
      if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); res.resume(); return }
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

// ── 极简 VOTable(BINARY) 解析：只支持本例出现的 char / double / int ──
function parseFields (xml) {
  const out = []
  const re = /<FIELD\b[^>]*>/g
  let m
  while ((m = re.exec(xml))) {
    const tag = m[0]
    const name = /name="([^"]+)"/.exec(tag)?.[1]
    const datatype = /datatype="([^"]+)"/.exec(tag)?.[1] || 'char'
    if (name) out.push({ name, datatype })
  }
  return out
}

function parseRows (xml, fields) {
  const stream = /<STREAM[^>]*>([\s\S]*?)<\/STREAM>/.exec(xml)?.[1]
  if (!stream) throw new Error('VOTable 里没有 STREAM，服务器可能返回了错误页：\n' + xml.slice(0, 400))
  const buf = Buffer.from(stream.replace(/\s+/g, ''), 'base64')
  const rows = []
  let p = 0
  const readDouble = () => { const v = buf.readDoubleBE(p); p += 8; return v }
  const readInt = () => { const v = buf.readInt32BE(p); p += 4; return v }
  const readChar = () => { const n = buf.readUInt32BE(p); p += 4; const s = buf.subarray(p, p + n).toString('utf8'); p += n; return s }

  while (p < buf.length) {
    const row = {}
    for (const f of fields) {
      if (f.datatype === 'char') row[f.name] = readChar()
      else if (f.datatype === 'double') row[f.name] = readDouble()
      else if (f.datatype === 'int') row[f.name] = readInt()
      else throw new Error('未支持的 datatype: ' + f.datatype)
    }
    rows.push(row)
  }
  return { rows, bytes: buf.length }
}

const url = `${ENDPOINT}?REQUEST=doQuery&LANG=ADQL&FORMAT=VOTABLE&QUERY=${encodeURIComponent(QUERY)}`
console.log('查询 HEASARC …')
const xml = await get(url)
if (/QUERY_STATUS" value="ERROR"/.test(xml)) {
  throw new Error('TAP 报错：' + /<INFO name="QUERY_STATUS"[^>]*>([^<]*)<\/INFO>/.exec(xml)?.[1])
}
const fields = parseFields(xml)
console.log('字段：', fields.map((f) => `${f.name}:${f.datatype}`).join(' '))
const { rows, bytes } = parseRows(xml, fields)
console.log(`解析 ${rows.length} 行 / ${bytes} 字节`)

const stars = []
let skipped = 0
for (const r of rows) {
  const ra = Number(r.ra_deg)
  const dec = Number(r.dec_deg)
  const plx = r.parallax
  const mag = r.vmag
  const bv = Number.isFinite(r.bv_color) ? r.bv_color : 0.6
  if (!Number.isFinite(ra) || !Number.isFinite(dec) || !(plx > 0) || !Number.isFinite(mag)) { skipped++; continue }
  const distLy = 3261.56 / plx           // d(pc) = 1000/plx(mas)，1 pc = 3.26156 ly
  if (distLy > 4000) { skipped++; continue }
  stars.push([
    +ra.toFixed(2), +dec.toFixed(2), +distLy.toFixed(2), +mag.toFixed(2),
    +Math.max(-0.4, Math.min(3.5, bv)).toFixed(2), r.hip_number | 0
  ])
}

const out = {
  source: 'NASA HEASARC TAP (heasarc.gsfc.nasa.gov) · hipparcos 主表 · ESA Hipparcos Catalogue 1997',
  query: QUERY,
  fetched: new Date().toISOString().slice(0, 10),
  count: stars.length,
  fields: ['ra_deg', 'dec_deg', 'dist_ly', 'vmag', 'bv', 'hip'],
  stars
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(out))
const kb = (fs.statSync(OUT).size / 1024).toFixed(0)
console.log(`写入 ${path.relative(ROOT, OUT)}：${stars.length} 颗（跳过 ${skipped}），${kb} KB`)
const d = stars.map((s) => s[2]).sort((a, b) => a - b)
console.log(`距离范围 ${d[0].toFixed(2)} – ${d[d.length - 1].toFixed(1)} ly，中位 ${d[Math.floor(d.length / 2)].toFixed(1)} ly`)
console.log(`星等范围 ${Math.min(...stars.map(s => s[3]))} – ${Math.max(...stars.map(s => s[3]))}`)