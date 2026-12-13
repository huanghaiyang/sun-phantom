import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'
const browser = await chromium.launch({ executablePath: EXE, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('pageerror', e => errs.push(String(e)))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(3000)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(4000)

// 相机跟着船头走，所以摆好船的姿态就能把黑洞摆到画面中间
async function face (dist, tiltUp, path) {
  await page.evaluate(({ dist, tiltUp }) => {
    const g = window.__game
    const s = g.ship
    const V = g.camera.position.constructor
    const M = g.camera.matrixWorld.constructor
    const bh = g.blackHole.group.position.clone()
    const away = new V(0.55, tiltUp, 1).normalize()
    const p = bh.clone().addScaledVector(away, dist)
    s.position.copy(p)
    s.velocity.set(0, 0, 0)
    if (g.gravVel) g.gravVel.set(0, 0, 0)
    const fwd = bh.clone().sub(p).normalize()
    const right = new V().crossVectors(fwd, new V(0, 1, 0)).normalize()
    const up = new V().crossVectors(right, fwd).normalize()
    s.root.quaternion.setFromRotationMatrix(new M().makeBasis(right, up, fwd.clone().negate()))
    g.updateBlackHole(0.016)
  }, { dist, tiltUp })
  await page.waitForTimeout(900)
  await page.screenshot({ path })
}

await face(2450, 0.1, 'docs/47-黑洞-近观.png')
await face(5200, 0.06, 'docs/48-黑洞-中景.png')

// 近地圆轨道：3.2R、9.44 u/s，跑 200 帧看它稳不稳
const orbit = await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  const V = g.camera.position.constructor
  const earth = g.solarSystem.bodies.find(b => b.data.name === '地球')
  const c = earth.holder.position.clone()
  const up = new V(0.18, 0.94, 0.3).normalize()
  s.position.copy(c).addScaledVector(up, 960)
  s.velocity.set(0, 0, 0)
  const tan = new V().crossVectors(up, new V(0, 1, 0)).normalize()
  g.gravVel = tan.clone().multiplyScalar(9.44)
  const M = g.camera.matrixWorld.constructor
  const look = tan.clone().addScaledVector(up, 0.16).normalize()
  const r2 = new V().crossVectors(look, new V(0, 1, 0)).normalize()
  const u2 = new V().crossVectors(r2, look).normalize()
  s.root.quaternion.setFromRotationMatrix(new M().makeBasis(r2, u2, look.clone().negate()))
  for (let i = 0; i < 200; i++) g.update(1 / 60)
  return {
    r: +s.position.distanceTo(earth.holder.position).toFixed(0),
    hud: g.state.gravity && { a: +g.state.gravity.a.toFixed(3), n: g.state.gravity.name }
  }
})
await page.waitForTimeout(700)
await page.screenshot({ path: 'docs/49-近地轨道.png' })
console.log(JSON.stringify({ orbit, errs }))
await browser.close()