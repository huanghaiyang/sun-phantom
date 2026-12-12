// 第 9 轮验证：星球尺寸比例 / 土星环新材质 / 陨石形状 / 开发者模式
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
const errors = []
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message) })
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE', m.text().slice(0, 400)) } })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2500)

const radii = await page.evaluate(() => window.__game.solarSystem.bodies.map((b) => ({ id: b.data.id, r: b.radius })))
console.log('RADII', JSON.stringify(radii))

// ── 土星环：3.4R 斜上方机位（能同时看到环面与环厚度感）
const ring = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const b = g.solarSystem.bodies.find((x) => x.data.id === 'saturn')
  b.holder.updateWorldMatrix(true, true)
  const c = new V(); b.mesh.getWorldPosition(c)
  b.holder.getWorldPosition(c)
  const R = b.radius
  const dir = new V(0.42, 0.46, 0.78).normalize()
  const eye = c.clone().add(dir.multiplyScalar(R * 2.9))
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.cruise = false
  g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
  g.ship.angularVelocity.set(0, 0, 0)
  for (let i = 0; i < 24; i++) g.update(0.02)
  g.composer.render()
  return { R, dist: +eye.distanceTo(c).toFixed(0), ring: !!b.ring, particles: !!(b.ring && b.ring.userData.particles) }
})
console.log('RING', JSON.stringify(ring))
await page.screenshot({ path: 'docs/qa/r9-saturn-ring.png' })

// ── 地球：低轨 1.35R，检查行星是否"压"下来（比例）
const earth = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const b = g.solarSystem.bodies.find((x) => x.data.id === 'earth')
  const c = new V(); b.holder.getWorldPosition(c)
  const R = b.radius
  const dir = new V(-0.55, 0.34, 0.76).normalize()
  const eye = c.clone().add(dir.multiplyScalar(R * 1.45))
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
  g.ship.angularVelocity.set(0, 0, 0)
  for (let i = 0; i < 24; i++) g.update(0.02)
  g.composer.render()
  return { R, dist: +eye.distanceTo(c).toFixed(0), ratio: +(R / 3.2).toFixed(1) }
})
console.log('EARTH', JSON.stringify(earth))
await page.screenshot({ path: 'docs/qa/r9-earth-scale.png' })

// ── 木星：1.8R，检查气态巨行星的比例
const jup = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const b = g.solarSystem.bodies.find((x) => x.data.id === 'jupiter')
  const c = new V(); b.holder.getWorldPosition(c)
  const R = b.radius
  // 从日照侧偏 42° 看：既有明亮半球，也能看到晨昏线
  const toSun = c.clone().negate().normalize()
  const side = new V(0, 1, 0).cross(toSun).normalize()
  const a = 42 * Math.PI / 180
  const dir = toSun.clone().multiplyScalar(Math.cos(a)).add(side.clone().multiplyScalar(Math.sin(a))).normalize()
  const eye = c.clone().add(dir.multiplyScalar(R * 2.1))
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
  g.ship.angularVelocity.set(0, 0, 0)
  for (let i = 0; i < 24; i++) g.update(0.02)
  g.composer.render()
  return { R, dist: +eye.distanceTo(c).toFixed(0) }
})
console.log('JUPITER', JSON.stringify(jup))
await page.screenshot({ path: 'docs/qa/r9-jupiter-scale.png' })

// ── 陨石：把船放到最近一条陨石带的贴身碎石中间
const rock = await page.evaluate(() => {
  const g = window.__game
  const a = g.asteroids
  const V = g.ship.position.constructor
  const c = a.clusters[3]
  g.ship.position.copy(c.center).add(new V(0, 0, 0))
  g.ship.velocity.set(0, 0, 0)
  for (let i = 0; i < 10; i++) g.update(0.05)
  const r = a._localRocks[0]
  if (r) {
    const eye = r.pos.clone().add(new V(12, 6, 12))
    g.ship.position.copy(eye)
    g.ship.root.quaternion.copy(g.aimQuaternion(r.pos.clone().sub(eye).normalize()))
    for (let i = 0; i < 12; i++) g.update(0.02)
  }
  g.composer.render()
  return { local: a._localRocks.length, count: a.rocks.count, seed: a._seeds ? a._seeds[0] : null }
})
console.log('ROCK', JSON.stringify(rock))
await page.screenshot({ path: 'docs/qa/r9-asteroids.png' })

// ── 开发者模式：G 键 → 满推 → 燃料不掉、速度突破常规极速
const dev = await page.evaluate(async () => {
  const g = window.__game
  const s = g.ship
  const before = { fuel: s.fuel, dev: !!s.dev }
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' }))
  s.throttle = 1
  s.cruise = true
  for (let i = 0; i < 240; i++) g.update(0.05)
  const after = { fuel: +s.fuel.toFixed(1), speed: +s.velocity.length().toFixed(0), dev: !!s.dev, hull: s.hull, stateDev: g.state.dev }
  return { before, after, off: !!s.dev }
})
console.log('DEV', JSON.stringify(dev))

// 开发者模式 HUD 截图（保持开启，帧内拉满推力，燃料显示 ∞）
await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  const V = s.position.constructor
  const b = g.solarSystem.bodies.find((x) => x.data.id === 'earth')
  const c = new V(); b.holder.getWorldPosition(c)
  const eye = c.clone().add(new V(-0.6, 0.42, 0.68).normalize().multiplyScalar(b.radius * 1.7))
  s.position.copy(eye)
  s.velocity.set(0, 0, 0)
  s.throttle = 1
  s.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
  for (let i = 0; i < 6; i++) g.update(0.016)
  g.composer.render()
})
await page.screenshot({ path: 'docs/qa/r9-devhud.png' })
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' })))

console.log('ERRORS', JSON.stringify(errors))
for (const f of ['docs/qa/r9-saturn-ring.png', 'docs/qa/r9-earth-scale.png', 'docs/qa/r9-jupiter-scale.png', 'docs/qa/r9-asteroids.png', 'docs/qa/r9-devhud.png']) {
  console.log('SHOT', f, fs.statSync(f).size)
}
await browser.close()