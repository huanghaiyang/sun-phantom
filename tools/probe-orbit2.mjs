import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
const out = await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const V = g.camera.position.constructor
  const tmp = new V()
  g.jumpToLowOrbit({ body: e, cost: 0 })
  const r0 = g.ship.position.distanceTo(e.holder.position)
  const gg = g.solarSystem.gravityAt(g.ship.position, tmp)
  return {
    r0: Math.round(r0), R: Math.round(e.radius),
    gravA: +gg.a.toFixed(4), gravTotal: +gg.total.toFixed(4), body: gg.body ? gg.body.data.id : null,
    gravVel: Math.round(g.gravVel.length()),
    vel: Math.round(g.ship.velocity.length()),
    days: g.days
  }
})
console.log('IMM', JSON.stringify(out))
for (let i = 0; i < 5; i++) {
  await page.waitForTimeout(250)
  const s = await page.evaluate(() => {
    const g = window.__game
    const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    const V = g.camera.position.constructor
    const gg = g.solarSystem.gravityAt(g.ship.position, new V())
    return {
      r: Math.round(g.ship.position.distanceTo(e.holder.position)),
      a: +gg.a.toFixed(3), body: gg.body ? gg.body.data.id : null,
      grav: Math.round(g.gravVel.length()),
      k: +g.solarSystem.localFrame(g.ship.position, new V()).toFixed(2),
      relSp: Math.round(g.state.gravity ? g.state.gravity.sp : -1)
    }
  })
  console.log(i, JSON.stringify(s))
}
await browser.close()
