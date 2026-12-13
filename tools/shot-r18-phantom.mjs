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
await page.waitForTimeout(3000)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-07-spawn.png' })

// 让幻象太阳进视野：转向它并等几秒
const info = await page.evaluate(() => {
  const g = window.__game
  const dir = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(dir))
  return {
    d: g.sun.group.position.distanceTo(g.ship.position),
    scale: g.sun.group.scale.x,
    camAim: dir.toArray()
  }
})
console.log(JSON.stringify(info))
await page.waitForTimeout(2600)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-07-sun-phantom.png' })
await browser.close()