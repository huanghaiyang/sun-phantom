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
await page.evaluate(() => { const g = window.__game; g.starMap.setOpen(true) })
await page.waitForTimeout(800)
await page.evaluate(() => {
  const g = window.__game
  const sm = g.starMap
  sm.dist = 1.4e12; sm.distTarget = 1.4e12; sm.setOpen(false)
  const e = sm.targets().find(t => t.id === 'solar:earth')
  g.starMapJump(e)
  window.__s = []
  const orig = g.jumpToLowOrbit.bind(g)
  g.jumpToLowOrbit = (t) => { orig(t); window.__s.push({ at: 'insert', hold: !!g.orbitHold, days: +g.days.toFixed(4) }) }
})
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(500)
  const s = await page.evaluate(() => {
    const g = window.__game
    const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    return {
      rel: +(g.ship.position.distanceTo(e.holder.position) / e.radius).toFixed(2),
      hold: !!g.orbitHold, days: +g.days.toFixed(3), phase: g.warp.phase,
      grav: Math.round(g.gravVel.length()), tr: (window.__s || []).length
    }
  })
  console.log(i, JSON.stringify(s))
}
await browser.close()
