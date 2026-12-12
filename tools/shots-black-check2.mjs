// 星表行星日照面特写 + 太阳系远景：找"方块黑贴图"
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

for (let k = 0; k < 4; k++) {
  const info = await page.evaluate((idx) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const star = g.galaxy.stars.find((s) => s.name === '半人马座α')
    g.ship.position.copy(star.pos).add(new V(2600, 0, 0))
    g.ship.velocity.set(0, 0, 0)
    for (let i = 0; i < 30; i++) g.update(0.05)
    const entry = g.starSystems.built.get(star.id)
    const b = entry.bodies[idx]
    b.mesh.updateWorldMatrix(true, false)
    const c = new V(); b.mesh.getWorldPosition(c)
    const R = b.data.radius
    // 从恒星一侧看过去（日照面）
    const toStar = star.pos.clone().sub(c).normalize()
    const side = new V(0, 1, 0).cross(toStar).normalize()
    const a = 35 * Math.PI / 180
    const dir = toStar.clone().multiplyScalar(Math.cos(a)).add(side.clone().multiplyScalar(Math.sin(a))).normalize()
    const eye = c.clone().add(dir.multiplyScalar(R * 2.1))
    g.ship.position.copy(eye)
    g.ship.velocity.set(0, 0, 0)
    g.ship.throttle = 0
    g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
    for (let i = 0; i < 18; i++) g.update(0.02)
    g.composer.render()
    return { i: idx, type: b.data.type, R: +R.toFixed(0), ring: !!b.ring }
  }, k)
  console.log('P', JSON.stringify(info))
  await page.screenshot({ path: `docs/qa/black-sys-${k}.png` })
}

// 太阳系远景：全部行星同框
await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const eye = new V(0, 2600, 5200)
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.root.quaternion.copy(g.aimQuaternion(new V(0, 0, 0).sub(eye).normalize()))
  for (let i = 0; i < 20; i++) g.update(0.02)
  g.composer.render()
})
await page.screenshot({ path: 'docs/qa/black-wide.png' })
await browser.close()