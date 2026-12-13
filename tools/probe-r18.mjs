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
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-01-spawn.png' })
const info = await page.evaluate(() => {
  const g = window.__game
  const scene = g.scene
  const wire = []
  scene.traverse(o => {
    if (!o.visible) return
    const m = o.material
    const isWire = (m && m.wireframe) || o.type === 'LineSegments' || o.type === 'LineLoop' || o.type === 'Line'
    const matType = m ? m.type : ''
    if (isWire) {
      let p = o, path = []
      while (p && p !== scene) { path.push(p.type + (p.name ? '#' + p.name : '')); p = p.parent }
      wire.push({ t: o.type, mat: matType, vis: o.visible, path: path.join('<') })
    }
  })
  return {
    wire: wire.slice(0, 30),
    bodies: g.solarSystem.bodies.map(b => ({ id: b.data.id, lod: b.lod, dispR: Math.round(b.dispRadius) }))
  }
})
console.log(JSON.stringify(info, null, 1))
await browser.close()
