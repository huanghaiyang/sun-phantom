// 行星贴近特写：排查"方块黑贴图"
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2000)

const ids = ['mercury', 'venus', 'earth', 'mars']
for (const id of ids) {
  const info = await page.evaluate((pid) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const b = g.solarSystem.bodies.find((x) => x.data.id === pid)
    const c = new V(); b.holder.getWorldPosition(c)
    const R = b.radius
    const toSun = c.clone().negate().normalize()
    const side = new V(0, 1, 0).cross(toSun).normalize()
    const a = 38 * Math.PI / 180
    const dir = toSun.clone().multiplyScalar(Math.cos(a)).add(side.clone().multiplyScalar(Math.sin(a))).normalize()
    const eye = c.clone().add(dir.multiplyScalar(R * 1.18))
    g.ship.position.copy(eye)
    g.ship.velocity.set(0, 0, 0)
    g.ship.throttle = 0
    g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
    g.ship.angularVelocity.set(0, 0, 0)
    for (let i = 0; i < 20; i++) g.update(0.02)
    g.composer.render()
    return { R, dist: +eye.distanceTo(c).toFixed(0) }
  }, id)
  console.log(id, JSON.stringify(info))
  await page.screenshot({ path: `docs/qa/black-${id}.png` })
}
await browser.close()