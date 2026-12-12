import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const OUT = 'D:/sgames/sun-phantom/docs/qa'
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 })
await page.waitForTimeout(900)

// 编队飞行：每帧把船重新贴到行星大气里（行星本身在动，真实游玩时是掠过式突入）
const runEntry = (id, altFrac, speed, frames, tilt = 0) => page.evaluate(({ id, altFrac, speed, frames, tilt }) => {
  const g = window.__game
  g.paused = true
  const b = g.solarSystem.bodies.find((x) => x.data.id === id)
  const R = b.radius
  for (let i = 0; i < frames; i++) {
    g.solarSystem.update(g.days, 0.016)
    const p = b.holder.position
    g.ship.root.position.set(p.x + R * altFrac, p.y + R * tilt, p.z)
    g.ship.velocity.set(0, 0, -speed)
    g.ship.throttle = 1
    g.update(0.016)
  }
  g.composer.render()
  const e = g.state.entry || {}
  return {
    q: +(e.q || 0).toFixed(3),
    on: !!e.on,
    name: e.name || '',
    alt: +(e.alt || 0).toFixed(2),
    heat: +g.ship.heat.toFixed(1),
    hull: +g.ship.hull.toFixed(1),
    speed: +g.ship.velocity.length().toFixed(1),
    hudOpacity: document.getElementById('atmo-hud').style.opacity
  }
}, { id, altFrac, speed, frames, tilt })

const earth = await runEntry('earth', 1.10, 95, 90)
await page.screenshot({ path: path.join(OUT, 'a1-earth-entry.png') })

const jup = await runEntry('jupiter', 1.14, 130, 70, 0.03)
await page.screenshot({ path: path.join(OUT, 'a2-jupiter-entry.png') })

const mars = await runEntry('mars', 1.03, 60, 80)
await page.screenshot({ path: path.join(OUT, 'a3-mars-entry.png') })

// 退出大气
const exit = await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find((x) => x.data.id === 'earth')
  for (let i = 0; i < 80; i++) {
    g.solarSystem.update(g.days, 0.016)
    const p = b.holder.position
    g.ship.root.position.set(p.x + b.radius * 2.4, p.y, p.z)
    g.ship.velocity.set(0, 0, -40)
    g.update(0.016)
  }
  g.composer.render()
  const e = g.state.entry || {}
  return { q: +(e.q || 0).toFixed(3), on: !!e.on, heat: +g.ship.heat.toFixed(1) }
})
await page.screenshot({ path: path.join(OUT, 'a4-exit.png') })

await browser.close()
console.log(JSON.stringify({ earth, jup, mars, exit, errors }, null, 2))