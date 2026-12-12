// 星域展示截图：找一颗位于指定星域的具名恒星，停在其行星系里取景
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(3000)

// 1) 采样所有具名恒星所在的星域，挑目标
const pick = await page.evaluate((want) => {
  const g = window.__game
  const out = []
  for (const s of g.galaxy.stars) {
    g._sectorT = 0
    g.updateSector(0.016, s.pos)
    out.push({ name: s.name, ly: s.ly, sector: g.state.sector, pos: { x: s.pos.x, y: s.pos.y, z: s.pos.z } })
  }
  const hits = out.filter((o) => o.sector === want).sort((a, b) => a.ly - b.ly)
  return { want, hits: hits.slice(0, 6), all: [...new Set(out.map((o) => o.sector))] }
}, process.argv[2] || '金乌星区')
console.log(JSON.stringify(pick, null, 1))

if (!pick.hits.length) { await browser.close(); process.exit(0) }
const target = pick.hits[0]

// 2) 把船挪到该星系里，机头对准恒星
const setup = await page.evaluate((t) => {
  const g = window.__game
  const V = g.ship.position.constructor
  const star = g.galaxy.stars.find((s) => s.name === t.name)
  const dir = new V(t.pos.x, t.pos.y, t.pos.z).sub(new V(0, 0, 0)).normalize()
  // 从行星系外侧看进去：恒星在画面上方，行星在下方
  const off = new V(0, 900, 0).applyAxisAngle(new V(0, 1, 0), 0.6).add(dir.clone().multiplyScalar(-2600))
  const p = new V(t.pos.x, t.pos.y, t.pos.z).add(off)
  g.ship.position.copy(p)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.cruise = false
  g.ship.root.quaternion.copy(g.aimQuaternion(new V(t.pos.x, t.pos.y, t.pos.z).sub(p).normalize()))
  g.ship.angularVelocity.set(0, 0, 0)
  g._sectorT = 0
  for (let i = 0; i < 30; i++) { g.update(0.05) }
  return { sector: g.state.sector, dist: p.distanceTo(new V(t.pos.x, t.pos.y, t.pos.z)) }
}, target)
console.log('SETUP', JSON.stringify(setup))

await page.waitForTimeout(1200)
await page.evaluate(() => { const g = window.__game; g.composer.render() })
await page.waitForTimeout(300)
const out = `docs/qa/sector-${pick.want}.png`
await page.screenshot({ path: out })
console.log('SHOT', out, fs.statSync(out).size)

await browser.close()