import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs/qa'
fs.mkdirSync(OUT, { recursive: true })
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2600)

const report = {}

// ── ① 飞船恒在屏幕正中心 ───────────────────────────────────────────────
report.center = await page.evaluate(() => {
  const g = window.__game
  g.paused = false
  const out = []
  const Q = g.ship.root.quaternion.constructor
  const V = g.ship.position.constructor
  const axis = new V(0.3, 1, 0.2).normalize()
  for (const ang of [0, 0.7, -1.4, 2.2]) {
    g.ship.root.quaternion.multiply(new Q().setFromAxisAngle(axis, ang))
    g.ship.angularVelocity.set(0, 0, 0)
    for (let i = 0; i < 12; i++) g.update(0.05)
    // project() 用的是 camera.matrixWorldInverse，只有 renderer.render() 才会刷新它。
    // 纯逻辑推进时必须手动更新，否则量到的是上一帧的旧相机矩阵。
    g.camera.updateMatrixWorld(true)
    g.camera.matrixWorldInverse.copy(g.camera.matrixWorld).invert()
    const v = g.ship.position.clone().project(g.camera)
    out.push({ x: +v.x.toFixed(4), y: +v.y.toFixed(4) })
  }
  return { samples: out }
})

// ── ② 鼠标方向与流畅度 ────────────────────────────────────────────────
report.mouse = await page.evaluate(() => {
  const g = window.__game
  const run = (px, py, frames = 14) => {
    g.ship.root.quaternion.identity()
    g.ship.angularVelocity.set(0, 0, 0)
    g.look.yaw = 0
    g.look.pitch = 0
    g.pointer.inside = true
    g.pointer.x = px
    g.pointer.y = py
    for (let i = 0; i < frames; i++) g.update(0.05)
    const f = g.ship.forward()
    return { fx: +f.x.toFixed(3), fy: +f.y.toFixed(3), yaw: +g.look.yaw.toFixed(3), pitch: +g.look.pitch.toFixed(3) }
  }
  const right = run(0.75, 0)
  const up = run(0, -0.75)
  const still = run(0, 0)

  // 拖拽模式（未锁定时的兜底）：按住左键拖动 900px/s 应接近满舵
  g.ship.root.quaternion.identity()
  g.ship.angularVelocity.set(0, 0, 0)
  g.look.yaw = 0
  g.look.pitch = 0
  g.pointer.inside = true
  g.pointer.x = 0
  g.pointer.y = 0
  g.pointer.down = true
  g.pointer.dragged = 30
  g.pointer.dx = 45
  g.pointer.dy = 0
  g.update(0.05)
  const drag = { yaw: +g.look.yaw.toFixed(3) }
  g.pointer.down = false
  g.pointer.dragged = 0

  // 松手后 0.6s 内角速度应明显衰减（"停手就停"）
  g.ship.root.quaternion.identity()
  g.ship.angularVelocity.set(0, 0.6, 0)
  g.pointer.inside = false
  const w0 = g.ship.angularVelocity.length()
  for (let i = 0; i < 12; i++) g.update(0.05)
  const w1 = g.ship.angularVelocity.length()
  // HUD 悬停：光标停在星图上时不应产生转向指令（否则点星图会把船顶偏、并解除航向）
  g.ship.root.quaternion.identity()
  g.ship.angularVelocity.set(0, 0, 0)
  g.look.yaw = 0
  g.look.pitch = 0
  g.pointer.inside = true
  g.pointer.x = 0.85
  g.pointer.y = -0.7
  g.pointer.uiHover = true
  for (let i = 0; i < 10; i++) g.update(0.05)
  const uiHover = { fx: +g.ship.forward().x.toFixed(3), fy: +g.ship.forward().y.toFixed(3) }
  g.pointer.uiHover = false
  return { right, up, still, drag, uiHover, stop: { w0: +w0.toFixed(3), w1: +w1.toFixed(3) } }
})

// ── ③ Q/E 单次偏转 ────────────────────────────────────────────────────
report.rollKey = await page.evaluate(() => {
  const g = window.__game
  g.keys.clear()
  g.ship.angularVelocity.set(0, 0, 0)
  g.rollBurst = 0
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }))
  const burst = g.rollBurst
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }))
  const q0 = g.ship.root.quaternion.clone()
  for (let i = 0; i < 40; i++) g.update(0.05)
  const up = new (g.ship.position.constructor)(0, 1, 0)
  const f0 = up.clone().applyQuaternion(q0)
  const f1 = up.clone().applyQuaternion(g.ship.root.quaternion)
  return {
    burst: +burst.toFixed(3),
    burstDeg: +(burst * 180 / Math.PI).toFixed(1),
    appliedDeg: +(f0.angleTo(f1) * 180 / Math.PI).toFixed(1),
    residual: +g.rollBurst.toFixed(4)
  }
})

// ── ④ 行星自转速率 ────────────────────────────────────────────────────
report.spin = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find((b) => b.data.id === 'earth')
  const r0 = earth.mesh.rotation.y
  const t0 = g.elapsed
  for (let i = 0; i < 40; i++) g.update(0.05)
  const d = Math.abs(earth.mesh.rotation.y - r0)
  const dt = g.elapsed - t0
  return { radPerSec: +(d / dt).toFixed(4), secPerRev: +((Math.PI * 2) / (d / dt)).toFixed(1) }
})

// ── ⑤ 陨石带 + 采矿 ───────────────────────────────────────────────────
report.belts = await page.evaluate(() => {
  const g = window.__game
  return {
    clusters: g.asteroids.clusters.length,
    deposits: g.asteroids.deposits.length,
    points: g.asteroids.points.geometry.attributes.position.count,
    nearCluster: g.asteroids._activeCluster && g.asteroids._activeCluster.label,
    rocksDrawn: g.asteroids.rocks.count
  }
})
report.mining = await page.evaluate(() => {
  const g = window.__game
  const dep = g.asteroids.deposits.find((d) => !d.depleted && d.ore > 0)
  g.ship.position.copy(dep.pos).add(new (dep.pos.constructor)(70, 20, 0))
  g.ship.velocity.set(0, 0, 0)
  g.ship.fuel = 40
  g.update(0.05)
  const inRange = g.state.mining
  g.keys.add('KeyR')
  let mined = null
  for (let i = 0; i < 90; i++) {
    g.update(0.05)
    if (g.ship.fuel > 41) { mined = { fuel: +g.ship.fuel.toFixed(1), ore: dep.ore, kind: dep.name }; break }
  }
  g.keys.delete('KeyR')
  return {
    found: !!inRange,
    name: inRange && inRange.name,
    dist: inRange && +inRange.dist.toFixed(0),
    mined
  }
})

// ── ⑥ 多彩星域 ────────────────────────────────────────────────────────
report.sector = await page.evaluate(() => {
  const g = window.__game
  const u = g.starfield.userData.domeMat.uniforms
  const a0 = { name: g.state.sector, a: u.uA.value.toArray().map((n) => +n.toFixed(3)) }
  const V = g.ship.position.constructor
  g.ship.position.set(150000, 8000, -90000)
  for (let i = 0; i < 60; i++) g.update(0.05)
  const a1 = { name: g.state.sector, a: u.uA.value.toArray().map((n) => +n.toFixed(3)) }
  return { from: a0, to: a1, nebulaSprites: g.nebula.sprites.filter((s) => s.visible).length }
})

// ── ⑦ 星表行星系 ──────────────────────────────────────────────────────
report.starSystem = await page.evaluate(() => {
  const g = window.__game
  const star = g.galaxy.stars.find((s) => s.name === '天狼') || g.galaxy.stars[0]
  g.ship.position.copy(star.pos).add(new (star.pos.constructor)(2600, 700, 1500))
  g.ship.velocity.set(0, 0, 0)
  for (let i = 0; i < 30; i++) g.update(0.05)
  const entry = g.starSystems.built.get(star.id)
  const snap = g.starSystems.snapshot(g.ship.position)
  return {
    star: star.name,
    hip: star.hip,
    built: !!entry,
    planets: entry ? entry.bodies.length : 0,
    moons: entry ? entry.bodies.reduce((n, b) => n + b.moons.length, 0) : 0,
    names: entry ? entry.bodies.map((b) => b.data.name) : [],
    hud: snap ? snap.bodies.length : 0
  }
})
await page.evaluate(() => {
  const g = window.__game
  g.ship.position.copy(g.galaxy.stars.find((s) => s.name === '天狼').pos)
  g.ship.position.x += 5200
  g.ship.position.z += 3200
  g.ship.velocity.set(0, 0, 0)
  g.update(0.05)
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'r8-starsystem.png') })

// ── ⑧ 设定航向 + 跃迁直达 ─────────────────────────────────────────────
report.heading = await page.evaluate(() => {
  const g = window.__game
  const target = g.galaxy.stars.find((s) => s.name === '织女星') || g.galaxy.stars[2]
  g.keys.clear()
  g.ship.fuel = 100
  g.warp.phase = 'idle'
  g.warp.cooldown = 0
  g.heading = null
  g.setHeading(target, { silent: true })
  const before = g.ship.forward().dot(target.pos.clone().sub(g.ship.position).normalize())
  for (let i = 0; i < 120; i++) g.update(0.05)
  const after = g.ship.forward().dot(target.pos.clone().sub(g.ship.position).normalize())
  const headingHud = g.state.heading ? g.state.heading.name : null

  // 按住空格跃迁
  g.keys.add('Space')
  let jumped = false
  for (let i = 0; i < 120; i++) {
    g.update(0.05)
    if (g.warp.phase === 'idle' && g.state.jumps > 0) { jumped = true; break }
  }
  g.keys.delete('Space')
  const dist = g.ship.position.distanceTo(target.pos)
  return {
    target: target.name,
    dotBefore: +before.toFixed(3),
    dotAfter: +after.toFixed(3),
    hud: headingHud,
    jumped,
    jumps: g.state.jumps,
    distAfterJump: +dist.toFixed(0)
  }
})

// ── 星图点选设航向（真实鼠标点击画布）─────────────────────────────────
await page.evaluate(() => {
  const g = window.__game
  g.heading = null
  g.mapMode = 'galaxy'
  g.nextMapUpdate = 0
  g.update(0.05)
})
await page.waitForTimeout(500)
await page.waitForFunction(() => {
  const g = window.__game
  return g && g.state.orbitMap && g.state.orbitMap.mapMode !== 'local' && g.state.orbitMap.galaxy
}, { timeout: 6000 }).catch(() => {})
const pick = await page.evaluate(() => {
  const g = window.__game
  const s = g.galaxy.stars.find((x) => x.name === '织女星') || g.galaxy.stars[0]
  const k = 72 / g.state.orbitMap.galaxy.radius
  const cv = document.querySelector('.orbit-map canvas')
  const r = cv.getBoundingClientRect()
  return {
    name: s.name,
    x: r.left + ((84 + s.pos.x * k) / 168) * r.width,
    y: r.top + ((84 + s.pos.z * k) / 168) * r.height
  }
})
await page.mouse.click(pick.x, pick.y)
await page.waitForTimeout(300)
report.mapPick = {
  target: pick.name,
  heading: await page.evaluate(() => (window.__game.heading ? window.__game.heading.name : null)),
  hud: await page.evaluate(() => (window.__game.state.heading ? window.__game.state.heading.name : null))
}
await page.evaluate(() => { window.__game.mapMode = 'local'; window.__game.heading = null })

// ── 陨石带视觉截图（正对矿体）─────────────────────────────────────────
await page.evaluate(() => {
  const g = window.__game
  const dep = g.asteroids.deposits.find((d) => !d.depleted)
  const off = new (dep.pos.constructor)(78, 34, 96)
  g.ship.position.copy(dep.pos).add(off)
  g.ship.velocity.set(0, 0, 0)
  g.ship.cruise = false
  g.ship.throttle = 0
  g.ship.fuel = 35
  g.ship.root.quaternion.copy(g.aimQuaternion(dep.pos.clone().sub(g.ship.position).normalize()))
  g.keys.add('KeyR')
  for (let i = 0; i < 24; i++) g.update(0.05)
  g.keys.delete('KeyR')
  g.composer.render()
})
await page.screenshot({ path: path.join(OUT, 'r8-belt-mine.png') })

// ── 多彩星域截图：停进"某星区里的恒星行星系"，画面里同时有星域色、行星和卫星 ──
report.sectorShot = await page.evaluate(() => {
  const g = window.__game
  g.heading = null
  g.ship.cruise = false
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  const want = ['金乌星区', '礁湖星云', '蛇夫暗流', '紫潮']
  // 先扫一遍具名恒星，看它们各自落在哪个星区
  const seen = []
  for (const s of g.galaxy.stars) {
    g._sectorT = 0
    g.updateSector(0.016, s.pos)
    seen.push({ star: s, sector: g.state.sector })
  }
  const hits = seen.filter((o) => want.includes(o.sector)).sort((a, b) => a.star.ly - b.star.ly)
  const pick = hits[0] || seen[0]
  const V = g.ship.position.constructor
  const dir = pick.star.pos.clone().normalize()
  const off = new V(0, 900, 0).add(dir.clone().multiplyScalar(-2600))
  g.ship.position.copy(pick.star.pos).add(off)
  g.ship.root.quaternion.copy(g.aimQuaternion(pick.star.pos.clone().sub(g.ship.position).normalize()))
  g.ship.angularVelocity.set(0, 0, 0)
  g._sectorT = 0
  for (let k = 0; k < 60; k++) g.update(0.05)
  g.composer.render()
  return { name: g.state.sector, found: pick ? pick.sector : null, star: pick ? pick.star.name : null }
})
await page.screenshot({ path: path.join(OUT, 'r8-sector.png') })

report.errors = errors.slice(0, 12)
console.log(JSON.stringify(report, null, 2))
await browser.close()