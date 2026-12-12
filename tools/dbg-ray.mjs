import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
page.on('pageerror', e => console.log('ERR', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(1500)

const dbg = await page.evaluate(() => {
  const g = window.__game
  g.ship.position.set(3240, 0, 0)
  g.ship.velocity.set(0, 0, 0)
  g.asteroids.rebuildLocalRocks(g.ship.position, g.camera.position.clone().set(0, 0, -1))
  for (let i = 0; i < 6; i++) g.update(1 / 60)
  const a = g.asteroids
  const s0 = a.solids[0]
  const from = g.ship.position.clone()
  const dir = s0.pos.clone().sub(from).normalize()
  const dx = s0.pos.x - from.x
  const dy = s0.pos.y - from.y
  const dz = s0.pos.z - from.z
  const t = dx * dir.x + dy * dir.y + dz * dir.z
  const px = dx - dir.x * t
  const py = dy - dir.y * t
  const pz = dz - dir.z * t
  return {
    solids: a.solids.length,
    r: s0.r,
    typeofR: typeof s0.r,
    dist: Math.hypot(dx, dy, dz),
    t,
    perp: Math.hypot(px, py, pz),
    hit: !!a.rayHit(from, dir, 3000),
    dirLen: dir.length(),
    rocksCount: a.rocks.count,
    activeDist: a._activeDist
  }
})
console.log('DBG', JSON.stringify(dbg))
await browser.close()