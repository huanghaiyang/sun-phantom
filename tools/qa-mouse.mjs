import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1000)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(1200)

const q0 = await page.evaluate(() => {
  const g = window.__game
  g.ship.angularVelocity.set(0, 0, 0)
  const f = g.ship.forward()
  return { f: [f.x, f.y, f.z], mode: g.mouseMode, locked: g.locked, inside: g.pointer.inside }
})

// 1) 悬停转向（不点、不锁定）：把鼠标移到右侧
await page.mouse.move(1100, 360)
await page.waitForTimeout(900)
const hover = await page.evaluate(() => {
  const g = window.__game
  const f = g.ship.forward()
  return { f: [f.x, f.y, f.z], mode: g.mouseMode, cmd: g.look.yaw, av: g.ship.angularVelocity.toArray() }
})

// 2) 指针锁定：点画面中心
await page.mouse.click(640, 360)
await page.waitForTimeout(400)
const lockState = await page.evaluate(() => ({
  locked: window.__game.locked,
  el: document.pointerLockElement ? document.pointerLockElement.tagName : null,
  mode: window.__game.mouseMode
}))

// 3) 锁定后移动鼠标（相对位移）
const before = await page.evaluate(() => window.__game.ship.forward().toArray())
for (let i = 0; i < 12; i++) {
  await page.mouse.move(640 + i * 18, 360)
  await page.waitForTimeout(30)
}
await page.waitForTimeout(300)
const after = await page.evaluate(() => ({
  f: window.__game.ship.forward().toArray(),
  mode: window.__game.mouseMode,
  look: window.__game.look.yaw,
  av: window.__game.ship.angularVelocity.toArray()
}))

// 4) 键盘仍可用（A/D 偏航）
await page.keyboard.down('KeyA')
await page.waitForTimeout(400)
await page.keyboard.up('KeyA')
const kb = await page.evaluate(() => window.__game.ship.forward().toArray())

await browser.close()
console.log(JSON.stringify({ q0, hover, lockState, before, after, kb, errors }, null, 1))