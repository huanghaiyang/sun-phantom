import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1000)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(1800)

const result = await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  const log = []
  const frame = () => {
    g.ship.velocity.set(0, 0, 0)
    g.ship.angularVelocity.set(0, 0, 0)
    g.ship.heat = Math.min(g.ship.heat, 60)
    g.ship.hull = 100
    g.update(0.05)
  }
  const untilStage = (target, max) => {
    for (let i = 0; i < max; i++) {
      frame()
      if (g.mission.stage === target) return i + 1
    }
    return -1
  }

  log.push(['drift->chart frames', untilStage('chart', 600)])
  log.push(['chart->survey frames', untilStage('survey', 900)])
  log.push(['survey points', g.mission.points.length])

  for (let k = 0; k < 3; k++) {
    const p = g.mission.points[k]
    for (let i = 0; i < 120 && !p.collected; i++) {
      g.ship.position.copy(p.pos)
      frame()
    }
    log.push(['collect ' + (k + 1), p.collected, g.mission.collected])
  }

  log.push(['survey->choice frames', untilStage('choice', 1600)])
  log.push(['choice stage', g.mission.stage])

  // 飞向信标
  for (let i = 0; i < 80 && !g.state.finished; i++) {
    g.ship.position.copy(g.station.group.position).add({ x: 0, y: 0, z: 60 })
    frame()
  }
  log.push(['finish returned', g.state.finished, g.state.result])

  // 重开一次，验证 embraced 分支
  g.restart()
  g.paused = true
  const log2 = []
  untilStage('chart', 600)
  untilStage('survey', 900)
  for (let k = 0; k < 3; k++) {
    const p = g.mission.points[k]
    for (let i = 0; i < 120 && !p.collected; i++) { g.ship.position.copy(p.pos); frame() }
  }
  untilStage('choice', 1600)
  for (let i = 0; i < 400 && !g.state.finished; i++) {
    const toSun = g.sun.group.position.clone().sub(g.ship.position)
    g.ship.position.copy(g.sun.group.position).addScaledVector(toSun.normalize(), -Math.max(300, toSun.length()))
    g.ship.velocity.copy(g.sun.group.position.clone().sub(g.ship.position).normalize()).multiplyScalar(60)
    g.update(0.05)
  }
  log2.push(['finish embraced', g.state.finished, g.state.result, +(g.ship.position.distanceTo(g.sun.group.position)).toFixed(0)])
  return { log, log2, alerts: g.state.alerts.map(a => a.text), error: g.state.error || null }
})

console.log(JSON.stringify(result, null, 2))
console.log('console errors:', errors.slice(0, 6))
await browser.close()
