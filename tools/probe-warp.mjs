import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.evaluate(() => {
  const g = window.__game
  const fixed = g.days
  const origSS = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => origSS(fixed, dt)
  g.solarSystem.localFrame = () => 0        // 冻结时钟后不能再跟着公转，否则船被拽跑
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const V = g.camera.position.constructor
  const dir = new V(1, 0.25, 0.4).normalize()
  g.ship.position.copy(earth.holder.position).addScaledVector(dir, 0.18 * 3.19e10)
  g.ship.velocity.set(0, 0, 0)
  const fwd = earth.holder.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  g.clearHeading(true)
})
await page.waitForTimeout(600)
await page.keyboard.press('KeyT')
await page.keyboard.down('Space')
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(350)
  const s = await page.evaluate(() => {
    const g = window.__game
    const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    return {
      t: +g.elapsed.toFixed(1),
      phase: g.warp.phase, charge: +g.warp.charge.toFixed(2),
      space: g.keys.has('Space'), target: g.warp.target ? g.warp.target.name : null,
      jumps: g.state.jumps, paused: g.paused, finished: g.state.finished,
      rel: +(g.ship.position.distanceTo(e.holder.position) / e.radius).toFixed(1)
    }
  })
  console.log(i, JSON.stringify(s))
}
await page.keyboard.up('Space')
await page.waitForTimeout(1500)
const fin = await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  return { rel: +(g.ship.position.distanceTo(e.holder.position) / e.radius).toFixed(2), speed: Math.round(g.ship.velocity.length()), jumps: g.state.jumps }
})
console.log('FIN', JSON.stringify(fin))
await browser.close()