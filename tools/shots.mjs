import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs'
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(3200)

// 01 深空与幻象：默认苏醒视角
await page.evaluate(() => { window.__game.state.locked = true })
await page.screenshot({ path: path.join(OUT, '01-深空与幻象.png') })

// 03 巡航：星点被拉成放射线
await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  g.state.locked = true
  g.ship.fuel = 100
  g.ship.throttle = 1
  g.ship.cruise = true
  for (let i = 0; i < 150; i++) g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '03-巡航推进.png') })

// 04 跃迁穿越
await page.evaluate(() => {
  const g = window.__game
  g.ship.throttle = 0
  g.ship.cruise = false
  g.ship.velocity.set(0, 0, 0)
  g.ship.fuel = 100
  g.keys.delete('Space')
  for (let i = 0; i < 4; i++) g.update(0.05)
  g.keys.add('Space')
  for (let i = 0; i < 200; i++) {
    g.update(0.05)
    if (g.warp.phase === 'transit' && g.warp.t > 0.42) break
  }
  g.composer.render()
})
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '04-跃迁.png') })

// 05 抵达恒星
await page.evaluate(() => {
  const g = window.__game
  g.keys.delete('Space')
  for (let i = 0; i < 90; i++) g.update(0.05)
  const st = g.galaxy.stars[3]
  g.ship.position.copy(st.pos).addScaledVector(st.pos.clone().normalize(), -3400)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.heat = 38
  const to = st.pos.clone().sub(g.ship.position).normalize()
  g.ship.root.lookAt(g.ship.position.clone().sub(to.multiplyScalar(120)))
  for (let i = 0; i < 50; i++) g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '05-抵达恒星.png') })

// 06 银河星图（锁定该恒星）
await page.evaluate(() => {
  const g = window.__game
  if (g.mapMode !== 'galaxy') g.toggleMap()
  g.warp.target = g.galaxy.stars[3]
  for (let i = 0; i < 12; i++) g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '06-银河星图.png') })

// 02 幻象逼近：把任务推到 echo 阶段（幻象压到 0.85 AU、强度拉满）
const echo = await page.evaluate(() => {
  const g = window.__game
  if (g.mapMode === 'galaxy') g.toggleMap()
  g.restart()
  g.paused = true
  const frame = () => {
    g.ship.velocity.set(0, 0, 0)
    g.ship.angularVelocity.set(0, 0, 0)
    g.ship.hull = 100
    g.update(0.05)
  }
  const untilStage = (t, max) => { for (let i = 0; i < max; i++) { frame(); if (g.mission.stage === t) return i + 1 } return -1 }
  untilStage('chart', 600)
  untilStage('survey', 900)
  for (let k = 0; k < 3; k++) {
    const p = g.mission.points[k]
    for (let i = 0; i < 120 && !p.collected; i++) { g.ship.position.copy(p.pos); frame() }
  }
  untilStage('echo', 900)
  g.ship.throttle = 0.15
  for (let i = 0; i < 30; i++) frame()
  const to = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.lookAt(g.ship.position.clone().sub(to.multiplyScalar(100)))
  for (let i = 0; i < 40; i++) frame()
  g.composer.render()
  return { stage: g.mission.stage, distAu: +(g.phantom.dist / 1200).toFixed(2), intensity: +g.phantom.intensity.toFixed(2) }
})
console.log('echo state', JSON.stringify(echo))
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '02-幻象逼近.png') })

// 07 第三方交火：受控帧跑出曳光，再手动摆机位
const sk = await page.evaluate(() => {
  const g = window.__game
  g.restart()
  g.paused = true
  g.spawnSkirmish(2200)
  const s = g.skirmish
  for (let i = 0; i < 200; i++) {
    g.update(0.05)
    if (i > 25 && s.tracers.filter(t => t.alive).length >= 4) break
  }
  const alive = s.fighters.filter(f => f.alive)
  if (!alive.length) return null
  const mid = alive[0].group.position.clone().set(0, 0, 0)
  for (const f of alive) mid.add(f.group.position)
  mid.multiplyScalar(1 / alive.length)

  const cam = g.camera
  cam.position.set(mid.x + 680, mid.y + 200, mid.z + 680)
  cam.lookAt(mid)
  cam.fov = 60
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
  g.composer.render()
  return { alive: alive.length, tracers: s.tracers.filter(t => t.alive).length }
})
console.log('skirmish shot', JSON.stringify(sk))
await page.waitForTimeout(220)
await page.screenshot({ path: path.join(OUT, '07-第三方交火.png') })

await browser.close()
console.log('done')

