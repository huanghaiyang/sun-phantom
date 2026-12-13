import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1200, height: 700 } })
page.setDefaultTimeout(180000)
page.on('console', m => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 200)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2200)
await page.click('button.btn')
await page.waitForTimeout(4000)
await page.evaluate(() => {
  const g = window.__game
  const fixed = g.days
  const origSS = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => origSS(fixed, dt)
})

const place = (id, rel) => page.evaluate(({ id, rel }) => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === id)
  const V = g.camera.position.constructor
  const dir = new V().subVectors(new V(0, 0, 0), b.holder.position).normalize()
  dir.y += 0.22; dir.normalize()
  g.ship.position.copy(b.holder.position).add(dir.clone().multiplyScalar(b.radius * rel))
  g.ship.velocity.set(0, 0, 0)
  if (g.ship.angularVelocity) g.ship.angularVelocity.set(0, 0, 0)
  const Z = dir.clone()                                   // 船尾朝上，船头朝行星
  const X = new V().crossVectors(new V(0, 1, 0), Z).normalize()
  const Y = new V().crossVectors(Z, X).normalize()
  g.ship.root.quaternion.setFromRotationMatrix(new (g.camera.matrixWorld.constructor)().makeBasis(X, Y, Z))
  if (g.clearHeading) g.clearHeading()
  window.__b = b
  return b.data.id
}, { id, rel })

const shot = async (id, rel, file) => {
  await place(id, rel)
  await page.waitForTimeout(1400)
  await place(id, rel)
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/' + file })
  const info = await page.evaluate(() => {
    const g = window.__game, b = window.__b, V = g.camera.position.constructor
    const d = g.ship.position.distanceTo(b.holder.position)
    const f = new V(0, 0, -1).applyQuaternion(g.camera.quaternion).normalize()
    const toP = b.holder.position.clone().sub(g.camera.position).normalize()
    return { rel: +(d / b.radius).toFixed(2), lod: b.lod, dot: +f.dot(toP).toFixed(2), altKm: Math.round((d - b.radius) * 0.0046875) }
  })
  console.log(file, JSON.stringify(info))
}

await shot('mars', 1.16, '80-b-mars-1.16R.png')
await shot('earth', 1.18, '80-a-earth-1.18R.png')
await browser.close()