// 行星特写：贴近行星 2.2R，检查体积感（晨昏线 / 大气 / 环阴影）
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const starName = process.argv[2] || '半人马座α'
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 400)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(3000)

const info = await page.evaluate((name) => {
  const g = window.__game
  const star = g.galaxy.stars.find((s) => s.name === name)
  if (!star) return { err: 'no star' }
  const V = g.ship.position.constructor
  // 先把船丢到恒星旁，触发行星系构建
  g.ship.position.copy(star.pos).add(new V(2600, 0, 0))
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  for (let i = 0; i < 40; i++) g.update(0.05)
  const entry = g.starSystems.built.get(star.id)
  if (!entry) return { err: 'not built' }
  return {
    star: star.name,
    bodies: entry.bodies.map((b, i) => ({
      i, name: b.data.name, type: b.data.type, radius: b.data.radius, ring: !!b.ring,
      moons: b.moons.length
    }))
  }
}, starName)
console.log(JSON.stringify(info))

if (info.err) { await browser.close(); process.exit(0) }

// 拍气态巨行星（有环优先），再拍一颗岩质
const targets = []
const gas = info.bodies.find((b) => b.type === 'gas') || info.bodies[0]
const rock = info.bodies.find((b) => b.type !== 'gas')
targets.push({ idx: gas.i, tag: 'gas' })
if (rock) targets.push({ idx: rock.i, tag: 'rock' })

for (const t of targets) {
  const shot = await page.evaluate(({ name, idx }) => {
    const g = window.__game
    const V = g.ship.position.constructor
    const star = g.galaxy.stars.find((s) => s.name === name)
    const entry = g.starSystems.built.get(star.id)
    const b = entry.bodies[idx]
    b.mesh.updateWorldMatrix(true, false)
    const c = new V(); b.mesh.getWorldPosition(c)
    const R = b.data.radius
    // 从恒星侧偏 72° 看过去：既有明亮半球，也能看到晨昏线与夜面
    const toStar = star.pos.clone().sub(c).normalize()
    const side = new V(toStar.z, 0.30, -toStar.x).normalize()
    const ang = 72 * Math.PI / 180
    const dir = toStar.clone().multiplyScalar(Math.cos(ang)).add(side.clone().multiplyScalar(Math.sin(ang))).normalize()
    const eye = c.clone().add(dir.multiplyScalar(R * 2.7))
    g.ship.position.copy(eye)
    g.ship.velocity.set(0, 0, 0)
    g.ship.throttle = 0
    g.ship.cruise = false
    g.ship.root.quaternion.copy(g.aimQuaternion(c.clone().sub(eye).normalize()))
    g.ship.angularVelocity.set(0, 0, 0)
    for (let i = 0; i < 20; i++) g.update(0.02)
    g.composer.render()
    return { camDist: +eye.distanceTo(c).toFixed(1), R, ring: !!b.ring }
  }, { name: starName, idx: t.idx })
  console.log(t.tag, JSON.stringify(shot))
  const out = `docs/qa/planet-${starName}-${t.tag}.png`
  await page.screenshot({ path: out })
  console.log('SHOT', out, fs.statSync(out).size)
}

await browser.close()