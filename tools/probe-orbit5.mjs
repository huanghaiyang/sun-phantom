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
const a = await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const p0 = e.holder.position.clone()
  g.jumpToLowOrbit({ body: e, cost: 0 })
  const ship0 = g.ship.position.clone()
  return { p0: p0.toArray().map(v => Math.round(v)), ship0: ship0.toArray().map(v => Math.round(v)) }
})
const b = await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  return {
    holder: e.holder.position.toArray().map(v => Math.round(v)),
    ship: g.ship.position.toArray().map(v => Math.round(v)),
    days: +g.days.toFixed(5), hold: !!g.orbitHold,
    group: g.solarSystem.group.position.toArray().map(v => Math.round(v))
  }
})
console.log('TELEPORT', JSON.stringify(a))
console.log('NEXT', JSON.stringify(b))
await browser.close()
