// 交付截图：地表地形 / 贴地掠飞 / 近地大气 / 高空行星
//   node tools/shot-surface.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2400)

await page.evaluate(() => {
  window.__shot = function (id, alt, deg, pitchY) {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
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
        g.ship.position.copy(c).addScaledVector(dir, (b.groundR || b.dispRadius) + alt)
        g.ship.velocity.set(0, 0, 0)
        g.ship.hull = 100
        const up = dir.clone()
        const sunDir = c.clone().negate().normalize()
        let sh = sunDir.clone().sub(up.clone().multiplyScalar(sunDir.dot(up)))
        if (sh.lengthSq() < 1e-5) sh = c.clone().set(1, 0, 0)
        sh.normalize()
        const fwd = sh.clone().cross(up).normalize().applyAxisAngle(up, ang)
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
    g.composer.render()
    return { alt: +(g.ship.position.distanceTo(b.holder.position) - (b.groundR || b.dispRadius)).toFixed(1) }
  }
})

for (const [file, id, alt, deg, pitch] of [
  ['docs/37-地表地形.png', 'earth', 22, 0, 0.20],
  ['docs/38-近地大气.png', 'earth', 120, 14, 0.30],
  ['docs/39-高空行星.png', 'earth', 340, 26, 0.40],
  ['docs/40-火星地表.png', 'mars', 16, 10, 0.24]
]) {
  const info = await page.evaluate(([i, a, d, p]) => window.__shot(i, a, d, p), [id, alt, deg, pitch])
  await page.waitForTimeout(200)
  await page.screenshot({ path: file })
  console.log(file, JSON.stringify(info))
}
console.log('ERRORS', JSON.stringify(errors))
await browser.close()