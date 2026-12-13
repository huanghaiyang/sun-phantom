import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.keyboard.press('KeyM')
await page.waitForTimeout(1000)

const pos = await page.evaluate(() => {
  const g = window.__game, sm = g.starMap, w = window.innerWidth, h = window.innerHeight
  let best = null, bd = 1e18
  for (const s of g.galaxy.stars) {
    const p = s.pos.clone().project(sm.camera)
    if (p.z > 1) continue
    const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h
    const d = (x - w / 2) ** 2 + (y - h / 2) ** 2
    if (d < bd) { bd = d; best = { x, y } }
  }
  best.hover = sm.hover
  return best
})
await page.mouse.move(pos.x, pos.y)
await page.waitForTimeout(400)
const st = await page.evaluate(() => {
  const sm = window.__game.state.starMap
  return { hover: sm.hover, fuel: window.__game.ship.fuel, dev: window.__game.ship.dev }
})
console.log('STATE', JSON.stringify(st))

// 选中后缩放到太阳系看行星标记
await page.mouse.down(); await page.mouse.up()
await page.waitForTimeout(300)
await page.evaluate(() => { const sm = window.__game.starMap; sm.distTarget = 1.2e12 })
await page.waitForTimeout(900)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-a-local-system-map.png' })
const local = await page.evaluate(() => {
  const sm = window.__game.starMap
  const planets = [...sm.planetSprites.entries()].map(([id, sp]) => ({ id, op: +sp.material.opacity.toFixed(2), d: Math.round(sp.position.length() / 3.19e10) }))
  return { dist: Math.round(sm.dist), planets: planets.slice(0, 4) }
})
console.log('LOCAL', JSON.stringify(local))
await browser.close()