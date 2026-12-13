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
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200)) })

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
for (let i = 0; i < 90; i++) {
  if (await page.evaluate(() => !!(window.__game && window.__game.solarSystem && window.__game.solarSystem.bodies.length))) break
  await page.waitForTimeout(1000)
}
await page.waitForTimeout(3500)

const place = async (getter, dist, file, waitMs = 6000) => {
  const r = await page.evaluate(({ getter, dist }) => {
    const g = window.__game
    let p
    if (getter === 'sun') p = g.sun.group.getWorldPosition(g.ship.position.clone())
    else {
      const b = g.solarSystem.bodies.find((x) => x.data.id === getter)
      if (!b) return null
      p = b.holder.getWorldPosition(g.ship.position.clone())
      dist = b.radius * dist
    }
    g.ship.position.set(p.x + dist, p.y + dist * 0.10, p.z + dist * 0.30)
    if (g.ship.velocity) g.ship.velocity.set(0, 0, 0)
    if (g.ship.lookAt) g.ship.lookAt(p)
    return { dist: Math.round(dist) }
  }, { getter, dist })
  await page.waitForTimeout(waitMs)
  await page.screenshot({ path: OUT + file })
  console.log('shot', file, JSON.stringify(r))
}

// 地球：1.25R 掠过，看边缘大气与云
await place('earth', 1.25, 'r21-earth-limb.png', 7000)
// 金星：1.35R
await place('venus', 1.35, 'r21-venus-limb.png', 6000)
// 太阳：0.05 AU，日面 + 日冕（检查有无同心色阶/斑块）
await place('sun', 0.05 * 3.19e10, 'r21-sun-corona.png', 6000)

await browser.close()