import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
page.on('pageerror', e => console.log('[pageerror]', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)

const info = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const b = g.solarSystem.bodies.find(x => x.data.id === 'saturn')
  g.ship.position.copy(b.holder.position).addScaledVector(new V(-0.55, 0.30, 0.78).normalize(), b.dispRadius * 4.2)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  g.clearHeading(true)
  g.warp.phase = 'idle'
  g.ship.root.quaternion.copy(g.aimQuaternion(b.holder.position.clone().sub(g.ship.position).normalize()))
  return { placed: true }
})
await page.waitForTimeout(2500)
const info2 = await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'saturn')
  const d = g.ship.position.distanceTo(b.holder.position)
  const cam = g.camera
  return {
    lod: b.lod,
    ringVisible: b.ring.visible,
    ringScale: b.ring.scale.toArray(),
    ringMatrixScale: (() => { const v = new g.ship.position.constructor(); b.ring.getWorldScale(v); return v.toArray() })(),
    dist: Math.round(d), R: Math.round(b.dispRadius), dr: +(d / b.dispRadius).toFixed(2),
    camDistToRing: Math.round(cam.position.distanceTo(b.ring.getWorldPosition(new g.ship.position.constructor()))),
    atmoVisible: b.atmo.visible, tierCheck: b.lod
  }
})
console.log(JSON.stringify(info2, null, 1))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r19-ring-probe.png' })
await browser.close()