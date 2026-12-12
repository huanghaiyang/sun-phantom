import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2500)

const reset = () => page.evaluate(() => {
  const g = window.__game
  g.ship.root.quaternion.identity()
  g.ship.angularVelocity.set(0, 0, 0)
  g.look.yaw = 0
  g.look.pitch = 0
  g.rollPulse = 0
  g.pointer.dx = 0
  g.pointer.dy = 0
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  return g.ship.forward().toArray()
})

const state = () => page.evaluate(() => {
  const g = window.__game
  const f = g.ship.forward()
  const eul = new (Object.getPrototypeOf(g.ship.root.quaternion).constructor === Object ? Object : Object)()
  return { f: [f.x, f.y, f.z] }
})

// ── 1. 悬停：鼠标移右侧应右转(+X)
await reset()
await page.mouse.move(1180, 360)
await page.waitForTimeout(1400)
const hoverRight = await page.evaluate(() => {
  const g = window.__game
  const f = g.ship.forward()
  return { fx: f.x, fy: f.y, fz: f.z, cmdYaw: g.look.yaw }
})
await page.evaluate(() => { window.__game.pointer.inside = false })
await page.waitForTimeout(600)

// ── 2. 悬停：鼠标移上方应抬头(+Y)
await reset()
await page.mouse.move(640, 40)
await page.waitForTimeout(1400)
const hoverUp = await page.evaluate(() => {
  const g = window.__game
  const f = g.ship.forward()
  return { fx: f.x, fy: f.y, fz: f.z, cmdPitch: g.look.pitch }
})
await page.evaluate(() => { window.__game.pointer.inside = false })
await page.waitForTimeout(600)

// ── 3. 指针锁定下的相对位移
await reset()
await page.mouse.click(640, 360)
await page.waitForTimeout(500)
const lockState = await page.evaluate(() => ({
  locked: window.__game.locked, mode: window.__game.mouseMode
}))
for (let i = 0; i < 20; i++) {
  await page.mouse.move(640 + (i + 1) * 12, 360)
  await page.waitForTimeout(16)
}
await page.waitForTimeout(500)
const lockRight = await page.evaluate(() => {
  const g = window.__game
  const f = g.ship.forward()
  return { fx: f.x, fy: f.y, fz: f.z }
})

// ── 4. Q / E 单次横滚角度（峰值 + 2 秒后的停留角）
const rollTest = async (key) => {
  await page.evaluate(() => {
    const g = window.__game
    g.ship.root.quaternion.identity()
    g.ship.angularVelocity.set(0, 0, 0)
  })
  await page.keyboard.down(key)
  await page.waitForTimeout(70)
  await page.keyboard.up(key)
  let peak = 0
  let last = 0
  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(100)
    const r = await page.evaluate(() => {
      const g = window.__game
      return g.ship.root.rotation.z * 180 / Math.PI
    })
    if (Math.abs(r) > Math.abs(peak)) peak = r
    last = r
  }
  return { peakDeg: +peak.toFixed(1), settledDeg: +last.toFixed(1) }
}
const qTap = await rollTest('KeyQ')
const eTap = await rollTest('KeyE')

// ── 5. 真实星表
const stars = await page.evaluate(() => {
  const g = window.__game
  const rs = g.galaxy.realStars
  const named = g.galaxy.stars.map(s => ({
    hip: s.hip, name: s.name, ly: s.ly, r: +s.pos.length().toFixed(0),
    y: +s.pos.y.toFixed(0)
  }))
  const sorted = [...named].sort((a, b) => a.ly - b.ly)
  let monotonic = true
  for (let i = 1; i < sorted.length; i++) if (sorted[i].r < sorted[i - 1].r - 1) monotonic = false
  return {
    ready: rs.ready, realCount: rs.count, namedCount: named.length,
    samplePoints: g.galaxy.mapPoints.length, monotonic,
    nearestNamed: sorted.slice(0, 4),
    farthestNamed: sorted.slice(-3)
  }
})

// ── 6. 截图：银河全景 / 真实恒星
await page.evaluate(() => {
  const g = window.__game
  g.camMode = 'chase'
  g.ship.root.quaternion.identity()
  g.ship.position.set(0, 0, 0)
  g.camera.position.set(0, 4200, 9000)
  g.camera.lookAt(0, 0, 0)
  g.composer.render()
})
await page.waitForTimeout(300)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/s1-realsky.png' })

await page.evaluate(() => {
  const g = window.__game
  const s = g.galaxy.stars.find(x => x.name === '天狼')
  g.camera.position.copy(s.pos.clone().multiplyScalar(0.55).add(new (s.pos.constructor)(0, 300, 0)))
  g.camera.lookAt(s.pos)
  g.composer.render()
})
await page.waitForTimeout(300)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/s2-sirius.png' })

await browser.close()
console.log(JSON.stringify({
  hoverRight, hoverUp, lockState, lockRight, qTap, eTap, stars, errors
}, null, 1))