import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1000)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(1600)

const result = await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  const log = []
  g.spawnSkirmish(2400)
  const snap0 = g.skirmish.snapshot(g.ship.position)
  const frames = 240
  let tracersMax = 0
  for (let i = 0; i < frames; i++) {
    g.update(0.05)
    const alive = g.skirmish.tracers.filter(t => t.alive).length
    tracersMax = Math.max(tracersMax, alive)
    if (i % 60 === 0) log.push({ i, ...g.skirmish.snapshot(g.ship.position) })
  }
  const snapEnd = g.skirmish.snapshot(g.ship.position)
  return {
    spawn: snap0,
    log,
    end: snapEnd,
    tracersMax,
    active: g.skirmish.active,
    fighters: g.skirmish.fighters.length,
    aliveFighters: g.skirmish.fighters.filter(f => f.alive).length,
    kills: g.skirmish.kills,
    alerts: g.state.alerts.map(a => a.text),
    stateSkirmish: g.state.skirmish,
    markers: g.state.markers.filter(m => m.id === 9001)
  }
})

// 贴近交火区拍一张：先跑出曳光，再手动摆机位（不再 update，避免战机飞出画面）
const shot = await page.evaluate(() => {
  const g = window.__game
  const sk = g.skirmish
  // 跑到画面里至少有 4 根曳光（别跑太久，免得两边已经脱离）
  for (let i = 0; i < 200; i++) {
    g.update(0.05)
    if (i > 25 && sk.tracers.filter(t => t.alive).length >= 4) break
  }
  const alive = sk.fighters.filter(f => f.alive)
  if (!alive.length) return { ok: false }
  const mid = alive[0].group.position.clone().set(0, 0, 0)
  for (const f of alive) mid.add(f.group.position)
  mid.multiplyScalar(1 / alive.length)

  const cam = g.camera
  cam.position.set(mid.x + 620, mid.y + 190, mid.z + 620)
  cam.lookAt(mid)
  cam.fov = 60
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
  g.composer.render()
  const tracers = sk.tracers.filter(t => t.alive).length
  return { ok: true, alive: alive.length, tracers, mid: mid.toArray().map(Math.round) }
})
console.log('shot', JSON.stringify(shot))
await page.waitForTimeout(250)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/skirmish.png' })

// 再跑一段看会不会清场
const tail = await page.evaluate(() => {
  const g = window.__game
  for (let i = 0; i < 1500 && g.skirmish.active; i++) g.update(0.05)
  return { active: g.skirmish.active, kills: g.skirmish.kills, fighters: g.skirmish.fighters.length }
})

await browser.close()
console.log(JSON.stringify({ result, tail, errors }, null, 1))
