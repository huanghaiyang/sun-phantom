import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2400)
await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  g.ship.throttle = 0
  g.ship.velocity.set(0, 0, 0)
  g.ship.root.quaternion.identity()
  g.ship.heat = 46
  const p = g.ship.position
  const cam = g.camera
  cam.position.set(p.x - 5.4, p.y + 2.6, p.z - 5.2)
  cam.lookAt(p.x + 0.6, p.y + 0.05, p.z)
  cam.updateMatrixWorld(true)
  g.fillLight.position.copy(cam.position)
  g.fillLight.target.position.copy(p)
  g.composer.render()
})
await page.waitForTimeout(200)
await page.evaluate(() => window.__game.composer.render())
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/25-船体面板细节.png', clip: { x: 620, y: 330, width: 420, height: 320 } })
await browser.close()