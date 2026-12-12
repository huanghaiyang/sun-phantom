// 地表层分层隔离：逐层关掉，看画面里那块"白色山体"到底是谁
//   node tools/probe-surface.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2200)

await page.evaluate(() => {
  window.__probe = function (alt, deg, pitchY, opts = {}) {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
    const R = b.radius
    const days = g.days
    let sk = 1
    for (let i = 0; i < 8; i++) {
      const dR = sk + alt / R
      const t = Math.min(1, Math.max(0, (12 - dR) / 9))
      sk = 1 + 1.45 * t * t * (3 - 2 * t)
    }
    b.scaleK = sk
    b.holder.scale.setScalar(sk)
    b.dispRadius = R * sk
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < 8; i++) {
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
        const up = dir.clone()
        const sunDir = c.clone().negate().normalize()
        let sh = sunDir.clone().sub(up.clone().multiplyScalar(sunDir.dot(up)))
        if (sh.lengthSq() < 1e-5) sh = c.clone().set(1, 0, 0)
        sh.normalize()
        // 用 lookAt 基坐标摆姿态：Y 轴严格贴着地表法向，避免相机带 roll（画面斜着）
        const fwd = opts.down
          ? up.clone().negate()
          : sh.clone().cross(up).normalize().applyAxisAngle(up, deg * Math.PI / 180)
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
    }
    const T = b._terrain
    let diag = null
    if (T) {
      T.patch.updateWorldMatrix(true, false)
      const V3 = g.camera.position.constructor
      const py = new V3(0, 1, 0).applyQuaternion(T.patch.getWorldQuaternion(new g.camera.quaternion.constructor()))
      const pz = new V3(0, 0, 1).applyQuaternion(T.patch.getWorldQuaternion(new g.camera.quaternion.constructor()))
      const radial = g.ship.position.clone().sub(b.holder.position).normalize()
      diag = {
        patchNormalDotRadial: +py.dot(radial).toFixed(3),
        patchY: py.toArray().map(v => +v.toFixed(3)),
        patchZ: pz.toArray().map(v => +v.toFixed(3)),
        radial: radial.toArray().map(v => +v.toFixed(3)),
        patchWorldPosDist: +T.patch.getWorldPosition(new V3()).distanceTo(b.holder.position).toFixed(1),
        localPos: T.patch.position.toArray().map(v => +v.toFixed(1)),
        localQuat: T.patch.quaternion.toArray().map(v => +v.toFixed(3))
      }
    }
    if (T) {
      T.patch.visible = opts.patch !== false
      T.trees && (T.trees.visible = opts.trees !== false)
      T.rocks && (T.rocks.visible = opts.rocks !== false)
    }
    g.terrain.sky.visible = opts.sky !== false
    b.atmo.visible = opts.atmo !== false
    b.mesh.visible = opts.mesh !== false
    b.clouds && (b.clouds.visible = opts.clouds !== false)
    g.composer.render()
    return {
      alt: +(g.ship.position.distanceTo(b.holder.position) - (b.groundR || b.dispRadius)).toFixed(1),
      treeCount: T && T.trees ? T.trees.count : 0,
      uAmp: T ? T.patch.material.uniforms.uAmp.value.toFixed(2) : 0,
      uExtent: T ? T.patch.material.uniforms.uExtent.value.toFixed(1) : 0,
      uFog: T ? T.patch.material.uniforms.uFogK.value.toFixed(5) : 0,
      uHaze: T ? T.patch.material.uniforms.uHaze.value.toFixed(3) : 0,
      diag
    }
  }
})

const shots = [
  ['A-full', 26, 8, 0.22, {}],
  ['B-nopatch', 26, 8, 0.22, { patch: false }],
  ['C-nosky', 26, 8, 0.22, { sky: false }],
  ['D-only-ground', 26, 8, 0.22, { sky: false, atmo: false, mesh: false }],
  ['F-down40', 40, 8, 0.22, { sky: false, atmo: false, mesh: false, down: true }],
  ['G-down200', 200, 8, 0.22, { sky: false, atmo: false, mesh: false, down: true }],
  ['H-skim', 7, 0, 0.20, {}],
  ['I-skim-nopatch', 7, 0, 0.20, { patch: false }],
  ['J-skim-nosky', 7, 0, 0.20, { sky: false }],
  ['E-far', 90, 40, 0.35, {}]
]
for (const [name, alt, deg, p, opts] of shots) {
  const info = await page.evaluate(([a, d, pp, o]) => window.__probe(a, d, pp, o), [alt, deg, p, opts])
  await page.waitForTimeout(120)
  await page.screenshot({ path: `docs/qa/probe-${name}.png` })
  console.log(name, JSON.stringify(info))
}
console.log('ERRORS', JSON.stringify(errors))
await browser.close()