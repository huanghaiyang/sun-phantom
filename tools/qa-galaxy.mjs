import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs/qa'
fs.mkdirSync(OUT, { recursive: true })
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2600)

const report = {}

report.boot = await page.evaluate(() => {
  const g = window.__game
  const n = g.galaxy.nearest(g.ship.position)
  return {
    stars: g.galaxy.stars.length,
    galaxyPoints: g.galaxy.disk.geometry.attributes.position.count,
    mapPoints: g.galaxy.mapPoints.length,
    warpPhase: g.warp.phase,
    stage: g.mission.stage,
    nearest: n.star.name,
    nearestLy: +(n.dist / 60000).toFixed(2)
  }
})
await page.screenshot({ path: path.join(OUT, 'g1-boot.png') })

// ── 真实键盘：C 巡航开关 ──
await page.keyboard.press('c')
await page.waitForTimeout(300)
const cruiseOn = await page.evaluate(() => ({ cruise: window.__game.ship.cruise, throttle: +window.__game.ship.throttle.toFixed(2) }))
await page.keyboard.press('c')
await page.waitForTimeout(200)
const cruiseOff = await page.evaluate(() => window.__game.ship.cruise)
report.keyboardCruise = { on: cruiseOn, off: cruiseOff }

// ── 真实键盘：M 星图切换 ──
await page.keyboard.press('m')
await page.waitForTimeout(300)
const mapGalaxy = await page.evaluate(() => ({ mode: window.__game.mapMode, snap: !!window.__game.state.orbitMap.galaxy }))
await page.keyboard.press('m')
await page.waitForTimeout(200)
report.keyboardMap = { galaxy: mapGalaxy, backLocal: await page.evaluate(() => window.__game.mapMode) }

// ── 真实键盘：按住空格跃迁（含任务锚点重定位） ──
await page.evaluate(() => {
  const g = window.__game
  g.mission.stage = 'survey'
  g.mission.anchorPoints()
  window.__qa = {
    before: g.ship.position.clone(),
    fuel: g.ship.fuel,
    p0: g.mission.points.map(p => p.pos.clone())
  }
})
await page.keyboard.down('Space')
for (let i = 0; i < 90; i++) {
  await page.waitForTimeout(200)
  const done = await page.evaluate(() => window.__game.state.jumps > 0 && window.__game.warp.phase === 'idle')
  if (done) break
}
await page.keyboard.up('Space')
await page.waitForTimeout(600)

report.keyboardWarp = await page.evaluate(() => {
  const g = window.__game
  const qa = window.__qa
  const delta = g.ship.position.clone().sub(qa.before)
  const shiftErr = Math.max(...g.mission.points.map((p, i) => p.pos.clone().sub(qa.p0[i]).sub(delta).length()))
  return {
    jumps: g.state.jumps,
    phase: g.warp.phase,
    movedLy: +(delta.length() / 60000).toFixed(2),
    fuelUsed: +(qa.fuel - g.ship.fuel).toFixed(1),
    alertCount: g.state.alerts.length,
    lastAlert: g.state.alerts.length ? g.state.alerts[g.state.alerts.length - 1].text : '',
    surveyAnchorErr: +shiftErr.toFixed(2),
    visited: g.state.visited
  }
})

// ── 受控画面：巡航拖尾 ──
await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  g.ship.fuel = 100
  g.ship.throttle = 1
  g.ship.cruise = true
  for (let i = 0; i < 140; i++) g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(200)
await page.screenshot({ path: path.join(OUT, 'g2-cruise.png') })

report.cruisePhysics = await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  let vmax = 0
  for (let i = 0; i < 260; i++) { g.update(0.05); vmax = Math.max(vmax, s.velocity.length()) }
  const peak = vmax
  s.cruise = false
  let frames = 0
  while (s.velocity.length() > 96 && frames < 400) { g.update(0.05); frames++ }
  return { topSpeed: +peak.toFixed(0), topKms: +(peak * 0.2493).toFixed(0), backToNormalFrames: frames }
})

// ── 受控画面：跃迁穿越 ──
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
    if (g.warp.phase === 'transit' && g.warp.t > 0.42) { g.composer.render(); break }
  }
})
await page.waitForTimeout(200)
await page.screenshot({ path: path.join(OUT, 'g3-warp.png') })

report.warpVisual = await page.evaluate(() => {
  const g = window.__game
  return { phase: g.warp.phase, t: +g.warp.t.toFixed(2), fov: +g.camera.fov.toFixed(1), streakOpacity: +g.warpFX.material.opacity.toFixed(2) }
})

// ── 受控画面：银河星图 ──
await page.evaluate(() => {
  const g = window.__game
  g.keys.delete('Space')
  for (let i = 0; i < 60; i++) g.update(0.05)
  if (g.mapMode !== 'galaxy') g.toggleMap()
  g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(200)
await page.screenshot({ path: path.join(OUT, 'g4-galaxymap.png') })

// ── 受控画面：抵达一颗恒星 ──
await page.evaluate(() => {
  const g = window.__game
  const st = g.galaxy.stars[6]
  const out = st.pos.clone().normalize()
  g.ship.position.copy(st.pos).addScaledVector(out, -2600)
  g.ship.velocity.set(0, 0, 0)
  g.ship.heat = 38
  // 船头（-Z）朝向恒星
  const to = st.pos.clone().sub(g.ship.position).normalize()
  g.ship.root.lookAt(g.ship.position.clone().sub(to.multiplyScalar(100)))
  for (let i = 0; i < 45; i++) g.update(0.05)
  g.composer.render()
})
await page.waitForTimeout(200)
await page.screenshot({ path: path.join(OUT, 'g5-star.png') })

report.errors = errors.slice(0, 8)
report.errorCount = errors.length
console.log(JSON.stringify(report, null, 2))
await browser.close()

