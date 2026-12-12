// 第 10 轮回归：逼近放大 / 行星表面碰撞 / 极区方斑 / 炮击陨石掉矿回收
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const fs = require('fs')

const errors = []
const log = (...a) => console.log(...a)

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } })
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2500)

// ── 1. 逼近放大 ────────────────────────────────────────────────────────
const approach = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const c = earth.holder.position.clone()
  const outward = g.camera.position.clone().set(1, 0.25, 0.4).normalize()
  g.ship.position.copy(c).addScaledVector(outward, earth.radius * 3.0)
  g.ship.velocity.set(0, 0, 0)
  for (let i = 0; i < 240; i++) {
    g.ship.position.copy(earth.holder.position).addScaledVector(outward, earth.radius * 3.0)
    g.ship.velocity.set(0, 0, 0)
    g.update(1 / 60)
  }
  return {
    scaleK: earth.scaleK,
    dispRadius: earth.dispRadius,
    baseRadius: earth.radius,
    dist: g.ship.position.distanceTo(earth.holder.position)
  }
})
log('APPROACH', JSON.stringify(approach))

// ── 2. 继续压向地表：应被弹开，不穿模 ─────────────────────────────────
const surface = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const c = earth.holder.position.clone()
  const outward = g.camera.position.clone().set(1, 0.25, 0.4).normalize()
  const before = g.ship.hull
  for (let i = 0; i < 200; i++) {
    g.ship.position.copy(c).addScaledVector(outward, earth.dispRadius * 0.55)
    g.ship.velocity.set(0, 0, 0)
    g.update(1 / 60)
  }
  return {
    dist: g.ship.position.distanceTo(earth.holder.position),
    dispRadius: earth.dispRadius,
    inside: g.ship.position.distanceTo(earth.holder.position) < earth.dispRadius,
    hull: g.ship.hull,
    hullBefore: before
  }
})
log('SURFACE', JSON.stringify(surface))

// ── 3. 拍近距离地球（含极区）────────────────────────────────────────────
await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const c = earth.holder.position.clone()
  const outward = g.camera.position.clone().set(1, 0.35, 0.5).normalize()
  g.ship.position.copy(c).addScaledVector(outward, earth.dispRadius * 1.02)
  g.ship.velocity.set(0, 0, 0)
  const dir = c.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  for (let i = 0; i < 60; i++) g.update(1 / 60)
  g.composer.render()
})
await page.screenshot({ path: 'docs/31-逼近地球.png' })

// 极区特写：站在北极上方
await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const c = earth.holder.position.clone()
  const up = g.camera.position.clone().set(0, 1, 0.22).normalize()
  g.ship.position.copy(c).addScaledVector(up, earth.dispRadius * 1.55)
  g.ship.velocity.set(0, 0, 0)
  const dir = c.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  for (let i = 0; i < 60; i++) g.update(1 / 60)
  g.composer.render()
})
await page.screenshot({ path: 'docs/32-地球极区.png' })

// ── 4. 炮击陨石 → 掉矿 → 回收 ────────────────────────────────────────────
const rock = await page.evaluate(() => {
  const g = window.__game
  // 放到主带里，让岩石实体化
  g.ship.position.set(3240, 0, 0)
  g.ship.velocity.set(0, 0, 0)
  g.asteroids.rebuildLocalRocks(g.ship.position, g.camera.position.clone().set(0, 0, -1))
  for (let i = 0; i < 6; i++) g.update(1 / 60)
  const solids = g.asteroids.solids.length
  const sol = g.asteroids.solids.slice().sort((a,b)=>a.pos.distanceTo(g.ship.position)-b.pos.distanceTo(g.ship.position))[0]
  const from = g.ship.position.clone()
  const dir = sol.pos.clone().sub(from).normalize()
  // 把船头对准这块石头
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  const hit = g.asteroids.rayHit(from, dir, 6000)
  let shots = 0
  let destroyed = false
  while (shots < 12 && !destroyed) {
    const h = g.asteroids.rayHit(from, dir, 6000)
    if (!h) break
    const res = g.asteroids.hitRock(h, 16)
    shots++
    destroyed = !!(res && res.destroyed)
  }
  const pickups = g.asteroids.pickups.filter(p => p.life > 0).length
  g.ship.fuel = 40
  const fuelBefore = g.ship.fuel
  // 飞过去收
  if (pickups) {
    const p = g.asteroids.pickups.find(x => x.life > 0)
    g.ship.position.copy(p.pos)
    g.updatePickups()
  }
  return {
    solids, hasHit: !!hit, shots, destroyed, pickups,
    fuelBefore, fuelAfter: g.ship.fuel,
    ore: g.state.ore
  }
})
log('ROCK', JSON.stringify(rock))

// ── 5. 开火链路（按左键打石头）─────────────────────────────────────────
const fire = await page.evaluate(() => {
  const g = window.__game
  g.ship.position.set(3240, 0, 0)
  g.ship.velocity.set(0, 0, 0)
  g.asteroids.rebuildLocalRocks(g.ship.position, g.camera.position.clone().set(0, 0, -1))
  for (let i = 0; i < 6; i++) g.update(1 / 60)
  const sol = g.asteroids.solids.filter(s => !s.ref.dead).sort((a,b)=>a.pos.distanceTo(g.ship.position)-b.pos.distanceTo(g.ship.position))[0]
  if (!sol) return { ok: false }
  const dir = sol.pos.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  g.pointer.down = true
  const hp0 = sol.ref.hp
  let fired = 0
  for (let i = 0; i < 90; i++) {
    g.ship.root.quaternion.copy(g.aimQuaternion(dir))
    g.update(1 / 60)
    fired = g.weapon.shots
  }
  g.pointer.down = false
  return { ok: true, hp0, hp: sol.ref.hp, shots: fired, rockLock: !!g.weapon.rock }
})
log('FIRE', JSON.stringify(fire))

await page.evaluate(() => document.querySelector('#app').__vue__ ? null : null)
await browser.close()

log('ERRORS', JSON.stringify(errors))
fs.writeFileSync('docs/qa/round10.json', JSON.stringify({ approach, surface, rock, fire, errors }, null, 2))