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
await page.waitForTimeout(2000)
console.log(JSON.stringify(await page.evaluate(() => {
  const g = window.__game
  const out = []
  g.scene.traverse(o => {
    if ((o.type === 'Line' || o.type === 'LineSegments' || o.type === 'LineLoop') && o.visible) {
      let p = o, path = []
      while (p && p !== g.scene) { path.push(p.name || p.type); p = p.parent }
      const g2 = o.geometry
      const pos = g2 && g2.attributes.position
      out.push({
        type: o.type, path: path.join('/'), count: pos ? pos.count : 0,
        mat: o.material.type, color: '#' + (o.material.color ? o.material.color.getHexString() : ''),
        opacity: o.material.opacity, parentVisible: o.parent.visible,
        worldY: Math.round(o.getWorldPosition(new (o.position.constructor)()).y)
      })
    }
  })
  return out
}), null, 1))
await browser.close()
