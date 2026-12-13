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
await page.waitForTimeout(2200)
await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
  const V = g.camera.position.constructor
  const dir = new V(0.55, 0.28, 0.78).normalize()
  g.ship.position.copy(b.holder.position).addScaledVector(dir, (b.dispRadius || b.radius) * 2.0)
  g.ship.velocity.set(0,0,0); g.gravVel.set(0,0,0)
  const fwd = b.holder.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd)); g.clearHeading(true)
  window.__b = b
})
await page.waitForTimeout(2200)
console.log('LAYERS', JSON.stringify(await page.evaluate(() => {
  const b = window.__b
  const kids = []
  b.holder.traverse(o => {
    if (o.isMesh || o.isPoints) kids.push({ t: o.type, vis: o.visible, mat: o.material && o.material.type, n: o.name, seg: o.geometry && o.geometry.parameters ? o.geometry.parameters.widthSegments || o.geometry.parameters.segments : 0 })
  })
  return { tier: b.lod, terrainActive: !!(window.__game.terrain && window.__game.terrain.active), kids }
})))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-03-earth-base.png' })
await page.evaluate(() => { const b = window.__b; if (b.clouds) b.clouds.visible = false })
await page.waitForTimeout(700)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-03-earth-nocloud.png' })
await page.evaluate(() => { const b = window.__b; if (b.atmo) b.atmo.visible = false })
await page.waitForTimeout(700)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-03-earth-noatmo.png' })
await browser.close()
