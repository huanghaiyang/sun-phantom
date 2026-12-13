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
page.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)

// 等星表到货
for (let i = 0; i < 60; i++) {
  const n = await page.evaluate(() => (window.__game.galaxy.all ? window.__game.galaxy.all.length : 0))
  if (n > 500) { console.log('stars', n); break }
  await page.waitForTimeout(500)
}

// 1) 近距离恒星光球：天狼星，多个距离
for (const d of [16000, 9000, 4200]) {
  const info = await page.evaluate((dist) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const star = g.galaxy.allStars().find(s => s.name === '天狼') || g.galaxy.allStars()[3]
    const off = new V(0.34, 0.16, 0.92).normalize().multiplyScalar(dist)
    g.ship.position.copy(star.pos).add(off)
    g.ship.velocity.set(0, 0, 0)
    g.gravVel.set(0, 0, 0)
    g.clearHeading(true)
    g.warp.phase = 'idle'
    g.state.speed = 0
    const fwd = star.pos.clone().sub(g.ship.position).normalize()
    g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
    return { name: star.name, dist: g.ship.position.distanceTo(star.pos) }
  }, d)
  await page.waitForTimeout(1200)
  // 软件渲染下漂移很慢，但仍每 600ms 复位一次保证构图
  await page.evaluate((dist) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const star = g.galaxy.allStars().find(s => s.name === '天狼') || g.galaxy.allStars()[3]
    g.ship.position.copy(star.pos).add(new V(0.34, 0.16, 0.92).normalize().multiplyScalar(dist))
    g.ship.velocity.set(0, 0, 0)
    g.gravVel.set(0, 0, 0)
  }, d)
  await page.waitForTimeout(900)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/r19-star-${d}.png` })
  console.log('star', info.name, Math.round(info.dist))
}

// 2) 土星环：远中近三档看摩尔纹
for (const [mult, tag] of [[9.0, 'far'], [4.2, 'mid'], [2.2, 'near']]) {
  const place = () => page.evaluate(({ mult }) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const b = g.solarSystem.bodies.find(x => x.data.id === 'saturn')
    const dir = new V(-0.55, 0.30, 0.78).normalize()
    g.ship.position.copy(b.holder.position).addScaledVector(dir, (b.dispRadius || b.radius) * mult)
    g.ship.velocity.set(0, 0, 0)
    g.gravVel.set(0, 0, 0)
    g.clearHeading(true)
    g.warp.phase = 'idle'
    const fwd = b.holder.position.clone().sub(g.ship.position).normalize()
    g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
  }, { mult })
  await place()
  await page.waitForTimeout(1200)
  await place()
  await page.waitForTimeout(700)
  await place()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/r19-ring-${tag}.png` })
  console.log('ring', tag)
}

await browser.close()