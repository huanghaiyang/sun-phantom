import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs/'
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(300000)
page.on('pageerror', (e) => console.log('[pageerror]', e.message))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
for (let i = 0; i < 90; i++) {
  if (await page.evaluate(() => !!(window.__game && window.__game.solarSystem && window.__game.solarSystem.bodies.length))) break
  await page.waitForTimeout(1000)
}
await page.waitForTimeout(4000)

const info = await page.evaluate(() => {
  const g = window.__game
  return {
    sunKeys: Object.keys(g.sun || {}),
    sunPos: g.sun.group.position.toArray(),
    sunR: g.solarSystem.sunRadius || null
  }
})
console.log('SUN', JSON.stringify(info))

const place = async (dist, file) => {
  await page.evaluate(({ dist }) => {
    const g = window.__game
    const p = g.sun.group.getWorldPosition(g.ship.position.clone())
    g.ship.position.set(p.x + dist, p.y + dist * 0.12, p.z + dist * 0.2)
    if (g.ship.velocity) g.ship.velocity.set(0, 0, 0)
    if (g.ship.lookAt) g.ship.lookAt(p)
  }, { dist })
  await page.waitForTimeout(4500); console.log('SHIP', JSON.stringify(await page.evaluate(() => ({ p: window.__game.ship.position.toArray().map(v => +v.toFixed(0)), s: window.__game.sun.group.getWorldPosition(window.__game.ship.position.clone()).toArray().map(v => +v.toFixed(0)) }))))
  await page.screenshot({ path: OUT + file })
  console.log('shot', file)
}

await place(0.012 * 3.19e10, 'r21-sun-near.png')   // 0.012 AU：日面 + 日冕
await place(0.16 * 3.19e10, 'r21-sun-far.png')    // 0.16 AU：整颗恒星的辉光

await browser.close()
