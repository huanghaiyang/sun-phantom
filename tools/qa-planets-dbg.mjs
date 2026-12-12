import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const OUT = 'D:/sgames/sun-phantom/docs/qa'
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1200, height: 700 } })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 })
await page.waitForTimeout(900)

await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
  g.solarSystem.update(g.days, 0.016)
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 52; cam.updateProjectionMatrix()
  cam.position.set(p.x + R * 3.4, p.y + R * 0.9, p.z + R * 2.6)
  cam.lookAt(p.x, p.y, p.z)
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'd0-all.png') })

await page.evaluate(() => {
  const g = window.__game
  g.starfield.children.forEach(c => { if (c.isSprite) c.visible = false })
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'd1-no-nebula.png') })

await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
  b.clouds.visible = false
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'd2-no-clouds.png') })

await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
  b.atmo.visible = false
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'd3-no-atmo.png') })

await browser.close()
console.log('done')