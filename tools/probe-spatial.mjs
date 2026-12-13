import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(300000)
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 400)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2000)

// 等星表 + 空间库就绪
let ready = null
for (let i = 0; i < 180; i++) {
  ready = await page.evaluate(() => {
    const g = window.__game
    if (!g || !g.spatial) return null
    return {
      stars: g.galaxy.all ? g.galaxy.all.length : 0,
      ready: g.spatial.ready,
      mode: g.spatial.mode,
      counts: g.spatial.counts,
      buildMs: g.spatial.buildMs || 0,
      ingestMs: g.spatial.ingestMs || 0,
      error: g.spatial.error
    }
  })
  if (ready && ready.ready) break
  await page.waitForTimeout(1000)
}
console.log('READY', JSON.stringify(ready))

const stats = await page.evaluate(async () => {
  const g = window.__game
  await g.spatial.refreshFacets()
  return { facets: g.spatial.facets, snapshot: g.spatial.snapshot() }
})
console.log('FACETS', JSON.stringify(stats.facets))
console.log('SNAP', JSON.stringify({
  engine: stats.snapshot.engine,
  mode: stats.snapshot.mode,
  systems: stats.snapshot.systems,
  bodies: stats.snapshot.bodies,
  queryMs: stats.snapshot.queryMs
}))

// 跑一圈扫描预设，看结果与耗时
const scans = await page.evaluate(async () => {
  const g = window.__game
  const mod = await import('/src/game/SpatialIndex.js')
  const out = []
  for (const p of mod.SCAN_PRESETS) {
    const r = await g.spatial.scanPreset(p, g.ship.position)
    out.push({
      id: p.id,
      ms: r.ms,
      target: r.target ? { name: r.target.name, star: r.target.starName, ly: r.target.ly, kind: r.target.kind } : null,
      top: r.rows && r.rows[0] ? { name: r.rows[0].name, distance: Math.round(r.rows[0].distance) } : null
    })
  }
  return out
})
for (const s of scans) console.log('SCAN', JSON.stringify(s))

// 从太阳系跃迁到一颗星表星，验证 visited 回写
const jump = await page.evaluate(async () => {
  const g = window.__game
  const target = g.galaxy.allStars().find((s) => s.name === 'HIP 37901') || g.galaxy.allStars()[500]
  g.starMapJump(target)
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 200))
    if (g.warp.phase === 'idle' && g.galaxy.visited.has(target.id)) break
  }
  await new Promise((r) => setTimeout(r, 600))
  const db = await fetch('/api/spatial/stats').then((r) => r.json())
  return { target: target.name, visited: g.galaxy.visited.has(target.id), dbSignature: db.signature, counts: db.counts }
})
console.log('JUMP', JSON.stringify(jump))

await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r20-spatial-probe.png' })
await browser.close()