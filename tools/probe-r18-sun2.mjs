import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
page.on('pageerror', e => console.log('[pageerror]', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)

await page.evaluate(() => {
  const g = window.__game
  g.__frames = 0
  const old = g.update.bind(g)
  g.update = (dt) => { g.__frames++; return old(dt) }
})

const a = await page.evaluate(() => {
  const g = window.__game
  const R = 1.485e8
  const dir = new (g.ship.position.constructor)(0.72, 0.24, 0.62).normalize()
  g.ship.position.copy(g.sun.group.position).addScaledVector(dir, R * 6)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  const fwd = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  return { frames: g.__frames, ship: g.ship.position.toArray(), cam: g.camera.position.toArray(), rootPos: g.ship.root.position.toArray(), paused: g.state.paused, finished: g.state.finished }
})
console.log('immediately:', JSON.stringify(a))
await page.waitForTimeout(2000)
const b = await page.evaluate(() => {
  const g = window.__game
  return { frames: g.__frames, ship: g.ship.position.toArray(), cam: g.camera.position.toArray(), sun: g.sun.group.position.toArray(), d: g.ship.position.distanceTo(g.sun.group.position) / 1.485e8, phantom: g.phantom && g.phantom.intensity }
})
console.log('after 2s:', JSON.stringify(b))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/probe-r18-sun6.png' })
await browser.close()