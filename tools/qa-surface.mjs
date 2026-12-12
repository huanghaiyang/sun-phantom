// 第 11 轮回归：LOD / 地形补丁 / 植被 / 大气散射
//   node tools/qa-surface.mjs
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2200)

/**
 * 确定性取景：
 *  1) 先把 scaleK 迭代到收敛值（不然每个 pass 出生长的过程中，位置和半径互相追）
 *  2) 冻结星历 g.days，否则 60 帧 = 17 天，行星会飞走
 *  3) 用 groundR 收敛出真正的"离地高度"
 *  4) 视线沿地表切向（看地平线，而不是对着脚下的球心）
 */
await page.evaluate(() => {
  window.__hover = function (id, alt, deg, pitchY, frames = 8) {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const R = b.radius
    const days = g.days

    // scaleK 收敛：ship 在地面以上 alt 处 → d = R*sk + alt
    let sk = 1
    for (let i = 0; i < 8; i++) {
      const dR = sk + alt / R
      const t = Math.min(1, Math.max(0, (12 - dR) / 9))
      sk = 1 + 1.45 * t * t * (3 - 2 * t)
    }
    b.scaleK = sk
    b.holder.scale.setScalar(sk)
    b.dispRadius = R * sk

    let placed = 0
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < frames; i++) {
        g.days = days
        const c = b.holder.position
        const sun = c.clone().negate().normalize()
        const ang = deg * Math.PI / 180
        const x = sun.x * Math.cos(ang) - sun.z * Math.sin(ang)
        const z = sun.x * Math.sin(ang) + sun.z * Math.cos(ang)
        const dir = c.clone().set(x, pitchY, z).normalize()
        const r = (b.groundR || b.dispRadius) + alt
        g.ship.position.copy(c).addScaledVector(dir, r)
        g.ship.velocity.set(0, 0, 0)
        g.ship.hull = 100
        // 视线：先取太阳的水平方向，再绕上向量转 deg —— deg=0 是正侧光，deg=90 是正逆光
        const up = dir.clone()
        const sunDir = c.clone().negate().normalize()
        let sh = sunDir.clone().sub(up.clone().multiplyScalar(sunDir.dot(up)))
        if (sh.lengthSq() < 1e-5) sh = c.clone().set(1, 0, 0)
        sh.normalize()
        // 用 lookAt 基坐标摆姿态：Y 轴严格贴着地表法向，避免相机带 roll（画面斜着）
        const fwd = sh.clone().cross(up).normalize().applyAxisAngle(up, deg * Math.PI / 180)
        const zA = fwd.clone().negate().normalize()
        let xA = up.clone().cross(zA)
        if (xA.lengthSq() < 1e-6) xA = c.clone().set(1, 0, 0)
        xA.normalize()
        const yA = zA.clone().cross(xA).normalize()
        const mb = new g.camera.matrixWorld.constructor()
        mb.makeBasis(xA, yA, zA)
        g.ship.root.quaternion.setFromRotationMatrix(mb)
        g.update(1 / 60)
      }
      placed = g.ship.position.distanceTo(b.holder.position) - (b.groundR || b.dispRadius)
    }
    g.composer.render()
    const t = g.terrain
    return {
      alt: +placed.toFixed(2),
      scaleK: +b.scaleK.toFixed(3),
      dispR: +b.dispRadius.toFixed(1),
      groundR: +b.groundR.toFixed(1),
      relief: +(b.groundR - b.dispRadius).toFixed(2),
      lod: b.lod,
      terrainActive: !!(t.active && t.active === b),
      patchVisible: !!(b._terrain && b._terrain.patch.visible),
      skyAlpha: +t.skyMat.uniforms.uDensity.value.toFixed(2),
      atmoVisible: b.atmo.visible,
      haze: b._terrain ? +b._terrain.patch.material.uniforms.uHaze.value.toFixed(3) : null
    }
  }
})

const out = {}
for (const [name, id, alt, deg, pitch] of [
  ['HIGH', 'earth', 420, 20, 0.35],
  ['MID', 'earth', 120, 12, 0.30],
  ['LOW', 'earth', 26, 8, 0.22],
  ['SKIM', 'earth', 22, 0, 0.20],
  ['MARS', 'mars', 14, 6, 0.24]
]) {
  out[name] = await page.evaluate(([i, a, d, p]) => window.__hover(i, a, d, p), [id, alt, deg, pitch])
  await page.waitForTimeout(150)
  await page.screenshot({ path: `docs/qa/r11-${name}.png` })
  console.log(name, JSON.stringify(out[name]))
}

out.errors = errors
fs.writeFileSync('docs/qa/r11.json', JSON.stringify(out, null, 2))
console.log('ERRORS', JSON.stringify(errors))
await browser.close()