import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
page.on('pageerror', e => console.log('[pageerror]', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2000)

await page.evaluate(() => {
  const g = window.__game
  g.placePhantom = () => {}
  g.sun.group.position.set(0, 0, 0)
  g.sun.setVisualScale(1)
  const R = 1.485e8
  const dir = new (g.ship.position.constructor)(0.66, 0.30, 0.69).normalize()
  g.ship.position.copy(dir).multiplyScalar(R * 3.4)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  const fwd = new (g.ship.position.constructor)(0, 0, 0).sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  g.sun.setPhantom(1, 0.7)
})
await page.waitForTimeout(2600)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-05-sun-rays.png' })

// 只留光球，看日面本体
await page.evaluate(() => {
  const g = window.__game
  g.sun.rays.visible = false
  g.sun.halo.visible = false
  g.sun.corona.visible = false
  g.sun.loopGroup.visible = false
})
await page.waitForTimeout(1800)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-05-sun-photosphere.png' })
await browser.close()