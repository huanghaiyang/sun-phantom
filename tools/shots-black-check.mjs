// 星表行星 / 卫星 / 月球特写：继续排查"方块黑贴图"
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2000)

// 1) 月球 + 近地卫星
const moon = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const earth = g.solarSystem.bodies.find((x) => x.data.id === 'earth')
  const c = new V(); earth.holder.getWorldPosition(c)
  const m = earth.moon
  const mp = new V(); m.mesh.getWorldPosition(mp)
  const R = m.radius
  const eye = mp.clone().add(new V(0.5, 0.35, 0.8).normalize().multiplyScalar(R * 2.2))
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.root.quaternion.copy(g.aimQuaternion(mp.clone().sub(eye).normalize()))
  for (let i = 0; i < 20; i++) g.update(0.02)
  g.composer.render()
  return { moonR: R }
})
console.log('MOON', JSON.stringify(moon))
await page.screenshot({ path: 'docs/qa/black-moon.png' })

// 2) 星表行星：半人马座α 里最大的一颗
const sys = await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const star = g.galaxy.stars.find((s) => s.name === '半人马座α')
  g.ship.position.copy(star.pos).add(new V(2600, 0, 0))
  g.ship.velocity.set(0, 0, 0)
  for (let i = 0; i < 30; i++) g.update(0.05)
  const entry = g.starSystems.built.get(star.id)
  if (!entry) return { err: 'not built' }
  const body = entry.bodies.reduce((a, b) => (b.data.radius > a.data.radius ? b : a))
  body.mesh.updateWorldMatrix(true, false)
  const c = new V(); body.mesh.getWorldPosition(c)
  const R = body.data.radius
  const starDir = star.pos.clone().sub(c).normalize()
  const eye = c.clone().add(starDir.clone().multiplyScalar(-1).multiplyScalar(R * 1.9))
  g.ship.position.copy(eye)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
  for (let i = 0; i < 20; i++) g.update(0.02)
  g.composer.render()
  return { radius: R, type: body.data.type }
})
console.log('SYSPLANET', JSON.stringify(sys))
await page.screenshot({ path: 'docs/qa/black-sysplanet.png' })

await browser.close()