import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1000, height: 600 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2200)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.evaluate(() => {
  const g = window.__game
  const fixed = g.days
  const origSS = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => origSS(fixed, dt)
})
await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'mars')
  const V = g.camera.position.constructor
  const dir = new V().subVectors(new V(0, 0, 0), b.holder.position).normalize()
  dir.y += 0.22; dir.normalize()
  g.ship.position.copy(b.holder.position).add(dir.clone().multiplyScalar(b.radius * 1.16))
  g.ship.velocity.set(0, 0, 0)
  const fwd = dir.clone().negate()
  const right = new V().crossVectors(new V(0, 1, 0), fwd).normalize()
  const up = new V().crossVectors(fwd, right).normalize()
  g.ship.root.quaternion.setFromRotationMatrix(new (g.camera.matrixWorld.constructor)().makeBasis(right, up, fwd.negate()))
  window.__b = b
})
await page.waitForTimeout(1500)
const info = await page.evaluate(() => {
  const g = window.__game, b = window.__b, V = g.camera.position.constructor
  const cam = g.camera.position
  const f = new V(0, 0, -1).applyQuaternion(g.camera.quaternion)
  const toP = b.holder.position.clone().sub(cam).normalize()
  const T = g.terrain
  const patch = T.active && T.hold ? null : null
  return {
    dotPlanet: +f.dot(toP).toFixed(3),
    camDist: Math.round(cam.distanceTo(b.holder.position)),
    shipRel: +(g.ship.position.distanceTo(b.holder.position) / b.radius).toFixed(2),
    skyVisible: T.sky.visible,
    activeId: T.active ? T.active.data.id : null,
    alt: Math.round(T.alt)
  }
})
console.log(JSON.stringify(info))
await browser.close()