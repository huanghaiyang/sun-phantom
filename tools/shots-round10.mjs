// 第 10 轮截图：逼近尺度、极区/日照面细节、陨石带近景
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2200)

async function shot (name, fn) {
  await page.evaluate(fn)
  await page.waitForTimeout(120)
  await page.screenshot({ path: 'docs/' + name })
  console.log('SHOT', name)
}

const place = `
  window.__place = function (id, distK, deg, pitchY) {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const ang = deg * Math.PI / 180
    for (let i = 0; i < 150; i++) {
      const c = b.holder.position
      const d = c.clone().negate().normalize()               // 指向太阳
      const x = d.x * Math.cos(ang) - d.z * Math.sin(ang)
      const z = d.x * Math.sin(ang) + d.z * Math.cos(ang)
      const dir = c.clone().set(x, pitchY, z).normalize()
      g.ship.position.copy(c).addScaledVector(dir, b.dispRadius * distK)
      g.ship.velocity.set(0, 0, 0)
      const look = c.clone().sub(g.ship.position).normalize()
      g.ship.root.quaternion.copy(g.aimQuaternion(look))
      g.update(1 / 60)
    }
    g.composer.render()
    return { scaleK: b.scaleK, r: b.dispRadius, dist: g.ship.position.distanceTo(b.holder.position) }
  }`

await page.evaluate(place)

console.log(await page.evaluate(() => window.__place('earth', 1.6, 34, 0.18)))
await shot('31-逼近地球.png', () => window.__place('earth', 1.6, 34, 0.18))

await shot('32-地球近地轨道.png', () => window.__place('earth', 2.5, 44, 0.32))

await shot('36-地球高纬.png', () => window.__place('earth', 2.4, 22, 0.86))

await shot('33-木星与环.png', () => window.__place('jupiter', 2.0, 40, 0.3))

await shot('34-土星环近景.png', () => window.__place('saturn', 2.2, 45, 0.55))

await page.evaluate(() => {
  const g = window.__game
  g.ship.position.set(3240, 12, 40)
  g.ship.velocity.set(0, 0, 0)
  g.asteroids.rebuildLocalRocks(g.ship.position, g.camera.position.clone().set(0, 0, -1))
  for (let i = 0; i < 40; i++) g.update(1 / 60)
  const dir = g.camera.position.clone().set(0, 0.1, -1).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  g.composer.render()
})
await shot('35-陨石带近景.png', () => {
  const g = window.__game
  for (let i = 0; i < 3; i++) g.update(1 / 60)
  g.composer.render()
})

console.log('ERRORS', JSON.stringify(errors))
await browser.close()