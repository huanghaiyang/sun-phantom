import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) })
page.on('pageerror', e => errs.push('PAGEERROR ' + e.message.slice(0, 200)))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.mouse.click(640, 400)
await page.waitForTimeout(300)
await page.evaluate(() => {
  const g = window.__game
  const fixed = g.days
  const origSS = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => origSS(fixed, dt)
})

// 把船放到地球前 0.18 AU，机头对准地球
const info0 = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const V = g.camera.position.constructor
  const dir = new V(1, 0.25, 0.4).normalize()
  g.ship.position.copy(earth.holder.position).addScaledVector(dir, 0.18 * 3.19e10)
  g.ship.velocity.set(0, 0, 0)
  const fwd = earth.holder.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  g.clearHeading(true)
  return { distAU: +g.ship.position.distanceTo(earth.holder.position / 3.19e10) }
})
await page.waitForTimeout(900)
const aim = await page.evaluate(() => ({
  aim: window.__game.state.aim,
  target: window.__game.aimTarget ? window.__game.aimTarget.name : null
}))
console.log('AIM', JSON.stringify(aim))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-b-aim-bracket.png' })

// T 锁定 → 空格跃迁 → 等落地
await page.keyboard.press('KeyT')
await page.waitForTimeout(300)
const locked = await page.evaluate(() => ({ lock: window.__game.aimLock && window.__game.aimLock.name, aim: window.__game.state.aim }))
console.log('LOCK', JSON.stringify(locked))
await page.keyboard.down('Space')
// 软件渲染下帧率极低，充能靠游戏内时间累积，按住 9 s 墙钟才够 1.3 s 游戏时间
for (let i = 0; i < 30; i++) {
  await page.waitForTimeout(300)
  const st = await page.evaluate(() => ({ p: window.__game.warp.phase, c: window.__game.warp.charge, j: window.__game.state.jumps }))
  if (st.j > 0) break
}
await page.keyboard.up('Space')
await page.waitForTimeout(3000)

const after = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const d = g.ship.position.distanceTo(earth.holder.position)
  return {
    rel: +(d / earth.radius).toFixed(3),
    altKm: Math.round((d - earth.radius) * 0.0046875),
    speed: Math.round(g.ship.velocity.length()),
    jumps: g.state.jumps,
    bound: g.state.gravity ? g.state.gravity.bound : null,
    alerts: (g.state.alerts || []).map(a => a.text).slice(-3)
  }
})
console.log('ARRIVE', JSON.stringify(after))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-c-arrive-low-orbit.png' })
console.log('ERRORS', JSON.stringify(errs.slice(0, 5)))
await browser.close()
