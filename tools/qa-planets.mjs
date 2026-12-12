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
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))

const t0 = Date.now()
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(900)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForFunction(() => !!window.__game, null, { timeout: 30000 })
const bootMs = Date.now() - t0
await page.waitForTimeout(1200)

const report = { bootMs }

// ── 贴图接触表 ──
report.texMs = await page.evaluate(async () => {
  const mod = await import('/src/game/PlanetTextures.js')
  const t = performance.now()
  const set = mod.planetTextureSet()
  const cost = performance.now() - t

  const host = document.createElement('div')
  host.id = 'texsheet'
  host.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#07080c;padding:10px;display:grid;grid-template-columns:repeat(4,480px);gap:10px;font:12px monospace;color:#8ff'
  const items = []
  for (const [name, obj] of Object.entries(set)) {
    if (!obj || !obj.map) continue
    items.push([name + ':map', obj.map])
    if (obj.clouds) items.push([name + ':clouds', obj.clouds])
    if (obj.night) items.push([name + ':night', obj.night])
    if (obj.normal) items.push([name + ':normal', obj.normal])
  }
  for (const [label, tex] of items) {
    const cell = document.createElement('div')
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 240
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, 480, 240)
    ctx.drawImage(tex.image, 0, 0, 480, 240)
    ctx.fillStyle = 'rgba(0,0,0,.55)'
    ctx.fillRect(0, 0, 480, 16)
    ctx.fillStyle = '#7ff'
    ctx.fillText(label, 6, 12)
    cell.appendChild(c)
    host.appendChild(cell)
  }
  document.body.appendChild(host)
  window.__texsheetCount = items.length
  return { cached: Math.round(cost), items: items.length }
})

const sheetEl = await page.$('#texsheet')
await sheetEl.screenshot({ path: path.join(OUT, 'planets-textures.png') })
await page.evaluate(() => { const e = document.querySelector('#texsheet'); if (e) e.remove() })

// ── 行星实拍 ──
async function shoot (name, code) {
  const info = await page.evaluate(code)
  await page.evaluate(() => { window.__game.composer.render() })
  await page.waitForTimeout(120)
  await page.screenshot({ path: path.join(OUT, name) })
  return info
}

// 暂停主循环，手动摆机位
await page.evaluate(() => { const g = window.__game; g.paused = true })

const earth = 'window.__game.solarSystem.bodies.find(b => b.data.id === "earth")'

report.earthView = await shoot('p-earth-orbit.png', `(() => {
  const g = window.__game
  const b = ${earth}
  g.solarSystem.update(g.days, 0.016)
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 52; cam.updateProjectionMatrix()
  cam.position.set(p.x + R * 3.4, p.y + R * 0.9, p.z + R * 2.6)
  cam.lookAt(p.x, p.y, p.z)
  return { radius: R, dist: +(cam.position.distanceTo(p) / R).toFixed(2), planets: g.solarSystem.bodies.length }
})()`)

report.earthClose = await shoot('p-earth-close.png', `(() => {
  const g = window.__game
  const b = ${earth}
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 60; cam.updateProjectionMatrix()
  cam.position.set(p.x + R * 1.12, p.y + R * 0.42, p.z + R * 0.55)
  cam.lookAt(p.x + R * 0.2, p.y, p.z)
  return { dist: +(cam.position.distanceTo(p) / R).toFixed(2) }
})()`)

report.nightSide = await shoot('p-earth-night.png', `(() => {
  const g = window.__game
  const b = ${earth}
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 50; cam.updateProjectionMatrix()
  cam.position.set(p.x - R * 2.1, p.y + R * 0.7, p.z - R * 1.7)
  cam.lookAt(p.x, p.y, p.z)
  return { dist: +(cam.position.distanceTo(p) / R).toFixed(2) }
})()`)

report.saturn = await shoot('p-saturn.png', `(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(b => b.data.id === "saturn")
  g.solarSystem.update(g.days, 0.016)
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 50; cam.updateProjectionMatrix()
  cam.position.set(p.x + R * 2.6, p.y + R * 1.1, p.z + R * 2.2)
  cam.lookAt(p.x, p.y, p.z)
  return { radius: R }
})()`)

report.jupiter = await shoot('p-jupiter.png', `(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(b => b.data.id === "jupiter")
  const R = b.radius
  const p = b.holder.position
  const cam = g.camera
  cam.fov = 50; cam.updateProjectionMatrix()
  cam.position.set(p.x + R * 2.2, p.y + R * 0.6, p.z + R * 1.6)
  cam.lookAt(p.x, p.y, p.z)
  return { radius: R }
})()`)

report.moon = await shoot('p-moon.png', `(() => {
  const g = window.__game
  const b = ${earth}
  const m = b.moon.mesh
  const R = b.moon.radius
  const wp = new m.position.constructor()
  m.getWorldPosition(wp)
  const cam = g.camera
  cam.fov = 55; cam.updateProjectionMatrix()
  cam.position.set(wp.x + R * 2.6, wp.y + R * 1.0, wp.z + R * 2.0)
  cam.lookAt(wp.x, wp.y, wp.z)
  return { radius: R }
})()`)

// 其余行星巡检（机位固定放在向阳侧，保证看到昼夜分界）
for (const id of ['mercury', 'venus', 'mars', 'uranus', 'neptune']) {
  await shoot(`p-${id}.png`, `(() => {
    const g = window.__game
    const b = g.solarSystem.bodies.find(b => b.data.id === "${id}")
    const R = b.radius
    const p = b.holder.position
    const V = p.constructor
    const sun = new V(0, 0, 0).sub(p).normalize()
    const up = new V(0, 1, 0)
    const side = new V().crossVectors(sun, up).normalize()
    const cam = g.camera
    cam.fov = 50; cam.updateProjectionMatrix()
    cam.position.copy(p).addScaledVector(sun, R * 2.1).addScaledVector(side, R * 1.2).addScaledVector(up, R * 0.45)
    cam.lookAt(p.x, p.y, p.z)
    return { radius: R, lit: +(sun.dot(cam.position.clone().sub(p).normalize())).toFixed(2) }
  })()`)
}

// 恢复
await page.evaluate(() => { const g = window.__game; g.paused = false })

report.errors = errors
console.log(JSON.stringify(report, null, 2))
await browser.close()