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
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)
for (let i = 0; i < 60; i++) {
  const n = await page.evaluate(() => (window.__game.galaxy.all ? window.__game.galaxy.all.length : 0))
  if (n > 500) break
  await page.waitForTimeout(500)
}

await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  const star = g.galaxy.allStars().find(s => s.name === '天狼')
  g.ship.position.copy(star.pos).add(new V(0.34, 0.16, 0.92).normalize().multiplyScalar(4200))
  g.ship.velocity.set(0, 0, 0)
  g.gravVel.set(0, 0, 0)
  g.clearHeading(true)
  g.warp.phase = 'idle'
  const fwd = star.pos.clone().sub(g.ship.position).normalize()
  g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
})
await page.waitForTimeout(3000)

const info = await page.evaluate(() => {
  const g = window.__game
  const cam = g.camera
  const entry = [...g.starSystems.built.values()][0]
  const out = { disc: {}, bodies: [], far: [] }
  const d = g.galaxy.disc
  out.disc = {
    visible: d.visible,
    inScene: !!d.parent,
    uRadius: d.material.uniforms.uRadius.value,
    uOpacity: d.material.uniforms.uOpacity.value,
    hasProgram: !!d.material.program,
    pos: d.position.toArray().map(Math.round)
  }
  if (entry) {
    for (const b of entry.bodies) {
      const p = b.data
      const wp = b.mesh.getWorldPosition(new g.ship.position.constructor())
      const dd = wp.distanceTo(cam.position)
      const px = (p.radius / Math.max(dd, 1)) * 686
      out.bodies.push({
        name: p.name, radius: Math.round(p.radius), orbit: Math.round(p.orbit),
        dist: Math.round(dd), px: +px.toFixed(1),
        ring: !!b.ring, ringVis: b.ring ? b.ring.visible : null,
        haloVis: b.halo ? b.halo.visible : null,
        haloOp: b.halo ? +b.halo.material.opacity.toFixed(3) : null
      })
    }
  }
  // 找出所有 Ring/Plane/Torus 且距离 > 1000 的对象
  g.scene.traverse(o => {
    if (!o.visible || !o.geometry) return
    const t = o.geometry.type
    if (!/Ring|Torus|Plane|Circle/.test(t)) return
    const wp = o.getWorldPosition(new g.ship.position.constructor())
    const dd = wp.distanceTo(cam.position)
    if (dd < 1000) return
    out.far.push({ type: o.type, geo: t, d: Math.round(dd), mat: o.material.type, op: o.material.opacity })
  })
  return out
})
console.log(JSON.stringify(info, null, 1))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r19-probe.png' })
await browser.close()