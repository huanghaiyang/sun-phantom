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
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)

const info = await page.evaluate(() => {
  const g = window.__game
  const sun = g.sun
  return {
    pos: sun.group.position.toArray(),
    scale: sun.group.scale.toArray(),
    worldPos: sun.group.getWorldPosition(new (g.camera.position.constructor)()).toArray(),
    children: sun.group.children.map(c => ({
      type: c.type,
      geo: c.geometry ? c.geometry.type : null,
      r: c.geometry && c.geometry.parameters ? (c.geometry.parameters.radius || c.geometry.parameters.height || null) : null,
      visible: c.visible,
      renderOrder: c.renderOrder
    })),
    ship: g.ship.position.toArray(),
    camera: g.camera.position.toArray(),
    sunScreen: (() => {
      const v = sun.group.position.clone().project(g.camera)
      return [v.x, v.y, v.z]
    })()
  }
})
console.log(JSON.stringify(info, null, 1))

// 直接把船摆到太阳正前方 4 个半径处，并把相机放到合适位置（跟手写 moveToStar 一致）
const shot = await page.evaluate(() => {
  const g = window.__game
  const R = 1.485e8
  const dir = g.ship.position.clone().sub(g.sun.group.position)
  if (dir.lengthSq() < 1) dir.set(0.72, 0.24, 0.62)
  dir.normalize()
  g.ship.position.copy(g.sun.group.position).addScaledVector(dir, R * 5.0)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  g.clearHeading(true)
  g.warp.phase = 'idle'
  const fwd = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  return {
    ship: g.ship.position.toArray(),
    sun: g.sun.group.position.toArray(),
    camAfter: g.camera.position.toArray(),
    d: g.ship.position.distanceTo(g.sun.group.position) / R
  }
})
console.log(JSON.stringify(shot))
await page.waitForTimeout(2500)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/probe-r18-sun5.png' })

await page.evaluate(() => {
  const g = window.__game
  const R = 1.485e8
  g.ship.position.copy(g.sun.group.position).addScaledVector(new (g.ship.position.constructor)(0.72, 0.24, 0.62).normalize(), R * 12)
  const fwd = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
})
await page.waitForTimeout(2500)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/probe-r18-sun12.png' })
await browser.close()