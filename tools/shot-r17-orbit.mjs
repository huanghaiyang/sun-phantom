import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  g.jumpToLowOrbit({ body: e, cost: 0 })
})
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(300)
  const st = await page.evaluate(() => ({ p: window.__game.warp.phase }))
  if (st.p === 'idle') break
}
await page.waitForTimeout(2500)
console.log(JSON.stringify(await page.evaluate(() => {
  const g = window.__game
  const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const d = g.ship.position.distanceTo(e.holder.position)
  return { rel: +(d / e.radius).toFixed(3), altKm: Math.round((d - e.radius) * 0.0046875), grav: Math.round(g.gravVel.length()), phase: g.warp.phase }
})))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-g-low-orbit.png' })
await browser.close()
