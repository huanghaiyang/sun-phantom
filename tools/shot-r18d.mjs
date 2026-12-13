import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
page.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text()) })
page.on('pageerror', e => console.log('[pageerror]', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)

// 等星表加载完成
await page.waitForFunction(() => window.__game && window.__game.galaxy.allStars().length > 500, null, { timeout: 60000 })
const info = await page.evaluate(() => {
  const g = window.__game
  return {
    all: g.galaxy.allStars().length,
    named: g.galaxy.stars.length,
    pool: g.starSystems.pool.length,
    mapReal: !!(g.starMap && g.starMap.real),
    targets: g.starMap.starTargets().length
  }
})
console.log('stars:', JSON.stringify(info))

// ① 太阳：拉开一点距离看星芒与光球
await page.evaluate(() => {
  const g = window.__game
  const V = g.camera.position.constructor
  const R = g.sun.group.children.find(c => c.geometry && c.geometry.type === 'SphereGeometry')?.geometry.parameters.radius || 1.485e8
  const dir = new V(0.72, 0.24, 0.62).normalize()
  g.ship.position.copy(g.sun.group.position).addScaledVector(dir, R * 4.2)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  g.clearHeading(true)
  g.warp.phase = 'idle'
  g.orbitHold = true
  const fwd = g.sun.group.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
})
await page.waitForTimeout(3000)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-sun.png' })

// ② 木星 2.6R
await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'jupiter')
  const V = g.camera.position.constructor
  const dir = new V(0.55, 0.22, 0.80).normalize()
  g.ship.position.copy(b.holder.position).addScaledVector(dir, (b.dispRadius || b.radius) * 2.6)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  const fwd = b.holder.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
})
await page.waitForTimeout(3000)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-jupiter.png' })

// ③ 土星 3.4R
await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'saturn')
  const V = g.camera.position.constructor
  const dir = new V(-0.30, 0.34, 0.89).normalize()
  g.ship.position.copy(b.holder.position).addScaledVector(dir, (b.dispRadius || b.radius) * 3.4)
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  const fwd = b.holder.position.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
})
await page.waitForTimeout(3000)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-saturn.png' })

// ④ 星图：银河全景
await page.evaluate(() => { window.__game.toggleMap() })
await page.waitForTimeout(2000)
await page.evaluate(() => {
  // 悬停到星图中心附近，试一两颗目标
  const g = window.__game
  const sm = g.starMap
  sm.dist = 2.6e13
  sm.distTarget = 2.6e13
})
await page.waitForTimeout(1600)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-map.png' })

// ⑤ 随机挑一颗星表星：悬停 + 选中 + 跃迁
const pick = await page.evaluate(() => {
  const g = window.__game
  const list = g.galaxy.allStars().filter(s => !s.named && s.ly > 20 && s.ly < 300)
  const s = list[Math.floor(list.length * 0.37)]
  g.starMap.selected = g.starMap.starTargets().find(t => t.id === s.id)
  g.state.starMap = g.buildStarMapState()
  return { id: s.id, name: s.name, ly: s.ly }
})
console.log('picked:', JSON.stringify(pick))
await page.waitForTimeout(1200)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-map-pick.png' })

await page.evaluate(() => {
  const g = window.__game
  g.starMapJump(g.starMap.selected)
})
await page.waitForTimeout(6000)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r18-04-arrive.png' })
const after = await page.evaluate(() => {
  const g = window.__game
  const near = g.galaxy.nearest(g.ship.position)
  const sys = g.starSystems.snapshot(g.ship.position)
  return { near: near.star.name, distLy: near.dist / 1e13, bodies: sys ? sys.bodies.length : 0, visited: g.galaxy.visited.size }
})
console.log('arrived:', JSON.stringify(after))

await browser.close()