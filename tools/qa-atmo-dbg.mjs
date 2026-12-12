import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(700)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 })
await page.waitForTimeout(800)

const out = await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  g.solarSystem.update(g.days, 0.016)
  const bodies = g.solarSystem.bodies
  const b = bodies.find((x) => x.data.id === 'earth')
  const p = b.holder ? b.holder.position : null
  const info = {
    n: bodies.length,
    keys: Object.keys(b),
    radius: b.radius,
    hasHolder: !!b.holder,
    pos: p ? [p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1)] : null,
    shipPos: [g.ship.root.position.x.toFixed(1), g.ship.root.position.y.toFixed(1), g.ship.root.position.z.toFixed(1)],
    atmo: !!g.atmosphere
  }
  // 直接放进去再看 sample
  if (p) {
    g.ship.root.position.set(p.x + b.radius * 1.10, p.y, p.z)
    const hit = g.atmosphere.sample(g.ship.root.position, bodies)
    info.sample = hit ? { id: hit.id, alt: +hit.alt.toFixed(2), top: +hit.top.toFixed(2), depth: +hit.depth.toFixed(3) } : null
    info.dist = +g.ship.root.position.distanceTo(p).toFixed(2)
  }
  return info
})
console.log(JSON.stringify(out, null, 2))
await browser.close()