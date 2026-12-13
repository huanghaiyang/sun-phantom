import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('pageerror', e => errs.push(e.message.slice(0, 160)))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.keyboard.press('KeyM')
await page.waitForTimeout(900)
const spot = await page.evaluate(() => {
  const sm = window.__game.starMap
  sm.dist = 1.4e12; sm.distTarget = 1.4e12
  sm.orbit(0.0, -0.5)
  return null
})
await page.waitForTimeout(1200)
const hit = await page.evaluate(() => {
  const g = window.__game
  const sm = g.starMap
  const e = sm.targets().find(t => t.id === 'solar:earth')
  if (!e) return { err: 'no planet target', ids: sm.targets.map(t => t.id).slice(0, 40) }
  const v = e.pos.clone().project(sm.camera)
  return {
    name: e.name, px: Math.round((v.x * 0.5 + 0.5) * 1280), py: Math.round((-v.y * 0.5 + 0.5) * 760),
    z: +v.z.toFixed(3), dist: sm.dist
  }
})
console.log('SPOT', JSON.stringify(hit))
if (!hit.err) {
  await page.mouse.move(hit.px, hit.py)
  await page.waitForTimeout(500)
  await page.mouse.down(); await page.mouse.up()
  await page.waitForTimeout(600)
  console.log('SEL', JSON.stringify(await page.evaluate(() => {
    const sm = window.__game.starMap
    return { sel: sm.selected && sm.selected.name, hover: sm.hover && sm.hover.name }
  })))
  await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-e-map-local-select.png' })
  await page.keyboard.press('Space')
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(300)
    const st = await page.evaluate(() => ({ j: window.__game.state.jumps, open: window.__game.starMap.open }))
    if (st.j > 0) break
  }
  await page.waitForTimeout(2500)
  console.log('AFTER', JSON.stringify(await page.evaluate(() => {
    const g = window.__game
    const e = g.solarSystem.bodies.find(b => b.data.id === 'earth')
    const d = g.ship.position.distanceTo(e.holder.position)
    return { rel: +(d / e.radius).toFixed(3), altKm: Math.round((d - e.radius) * 0.0046875), jumps: g.state.jumps, bound: g.state.gravity ? g.state.gravity.bound : null }
  })))
  await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-f-map-jump-orbit.png' })
}
console.log('ERRORS', JSON.stringify(errs.slice(0, 4)))
await browser.close()

