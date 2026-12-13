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
})
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(700)
  const s = await page.evaluate(() => {
    const g = window.__game
    const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    const rel = g.ship.position.clone().sub(e.holder.position)
    return {
      alt: Math.round((rel.length() - e.radius) * 0.0046875),
      relR: +(rel.length() / e.radius).toFixed(3),
      grav: Math.round(g.gravVel.length()),
      bound: !!(g.state.gravity && g.state.gravity.bound),
      cap: g.state.gravity ? Math.round(g.state.gravity.vesc || 0) : null
    }
  })
  console.log(i, JSON.stringify(s))
}
await page.screenshot({ path: 'docs/91-d-orbit-hold.png' })
await browser.close()
