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
for (const [id, mult, name] of [['jupiter', 3.2, 'jupiter'], ['saturn', 4.5, 'saturn'], ['earth', 2.0, 'earth']]) {
  await page.evaluate(({ id, mult }) => {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const V = g.camera.position.constructor
    const dir = new V(0.55, 0.28, 0.78).normalize()
    g.ship.position.copy(b.holder.position).addScaledVector(dir, (b.dispRadius || b.radius) * mult)
    g.ship.velocity.set(0, 0, 0)
    g.gravVel.set(0, 0, 0)
    const fwd = b.holder.position.clone().sub(g.ship.position).normalize()
    g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
    g.clearHeading(true)
    g.warp.phase = 'idle'
  }, { id, mult })
  await page.waitForTimeout(2500)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/r18-02-${name}.png` })
}
await browser.close()
