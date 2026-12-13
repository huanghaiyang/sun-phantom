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
await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  g.jumpToLowOrbit({ body: e, cost: 0 })
  window.__trace = []
  const orig = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => {
    const e2 = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    const before = e2.holder.position.clone()
    orig(days, dt)
    const after = e2.holder.position.clone()
    if (window.__trace.length < 14) {
      window.__trace.push({
        days: +days.toFixed(6), dt: +dt.toFixed(4), hold: !!g.orbitHold,
        moved: Math.round(before.distanceTo(after)),
        relR: +(g.ship.position.distanceTo(after) / e2.radius).toFixed(2)
      })
    }
  }
})
await page.waitForTimeout(1500)
console.log(JSON.stringify(await page.evaluate(() => window.__trace), null, 0))
await browser.close()
