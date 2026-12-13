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

// ① 黑洞近观（带极向喷流）
await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  const V = g.camera.position.constructor
  const M = g.camera.matrixWorld.constructor
  const bh = g.blackHole.group.position.clone()
  const p = bh.clone().addScaledVector(new V(0.62, 0.22, 1).normalize(), 2600)
  s.position.copy(p)
  s.velocity.set(0, 0, 0)
  if (g.gravVel) g.gravVel.set(0, 0, 0)
  const fwd = bh.clone().sub(p).normalize()
  const right = new V().crossVectors(fwd, new V(0, 1, 0)).normalize()
  const up = new V().crossVectors(right, fwd).normalize()
  s.root.quaternion.setFromRotationMatrix(new M().makeBasis(right, up, fwd.clone().negate()))
  g.updateBlackHole(0.016)
})
await page.waitForTimeout(900)
await page.screenshot({ path: 'docs/50-黑洞-喷流.png' })

// ② 逼近序列：8R → 1.35R，看它是不是一直在长大、最后被捕获
const steps = [8, 4.2, 2.4, 1.35]
const log = []
for (let i = 0; i < steps.length; i++) {
  const rec = await page.evaluate(({ mult }) => {
    const g = window.__game
    const s = g.ship
    const V = g.camera.position.constructor
    const M = g.camera.matrixWorld.constructor
    const earth = g.solarSystem.bodies.find(b => b.data.name === '地球')
    const c = earth.holder.position.clone()
    const R = earth.radius
    const dir = new V(0.25, 0.62, 0.74).normalize()
    s.position.copy(c).addScaledVector(dir, R * mult)
    const tan = new V().crossVectors(dir, new V(0, 1, 0)).normalize()
    const vEsc = Math.sqrt(2 * earth.mu / (R * mult))
    s.velocity.copy(tan).multiplyScalar(vEsc * 0.62)
    g.gravVel = tan.clone().multiplyScalar(vEsc * 0.62)
    g._wasBound = false
    // 船头朝向行星
    const look = dir.clone().negate()
    const r2 = new V().crossVectors(look, new V(0, 1, 0)).normalize()
    const u2 = new V().crossVectors(r2, look).normalize()
    s.root.quaternion.setFromRotationMatrix(new M().makeBasis(r2, u2, look.clone().negate()))
    for (let k = 0; k < 90; k++) g.update(1 / 60)
    g.composer.render()
    return {
      mult,
      R: +earth.radius.toFixed(0),
      dispR: +earth.dispRadius.toFixed(0),
      scaleK: +earth.scaleK.toFixed(3),
      distR: +(s.position.distanceTo(earth.holder.position) / earth.dispRadius).toFixed(2),
      lod: earth.lod,
      g: g.state.gravity && {
        bound: g.state.gravity.bound,
        apo: +g.state.gravity.apo.toFixed(2),
        sp: +g.state.gravity.sp.toFixed(2),
        vEsc: +g.state.gravity.vEsc.toFixed(2)
      }
    }
  }, { mult: steps[i] })
  log.push(rec)
  await page.waitForTimeout(500)
  await page.screenshot({ path: `docs/5${1 + i}-逼近地球-${steps[i]}R.png` })
}
console.log(JSON.stringify({ log, errs }))
await browser.close()