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
  window.__log = []
  const orig = g.solarSystem.gravityAt.bind(g.solarSystem)
  g.solarSystem.gravityAt = (pos, out) => {
    const r = orig(pos, out)
    if (window.__log.length < 40) {
      window.__log.push({ tot: +r.total.toFixed(4), a: +r.a.toFixed(4), body: r.body ? r.body.data.id : null, dt: +(g.dt || 0).toFixed(4) })
    }
    return r
  }
  g.jumpToLowOrbit({ body: e, cost: 0 })
})
await page.waitForTimeout(1200)
const out = await page.evaluate(() => ({ log: window.__log.slice(0, 12), grav: Math.round(window.__game.gravVel.length()) }))
console.log(JSON.stringify(out))
await browser.close()
