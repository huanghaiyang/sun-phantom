// 尺度对照：同一颗地球，四档距离，看飞船在画面里的相对大小
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({ executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe', args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('pageerror', e => errs.push(e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2200)

await page.evaluate(() => {
  window.__scaleShot = function (id, alt, deg) {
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
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < 8; i++) {
        g.days = days
        const c = b.holder.position
        const sun = c.clone().negate().normalize()
        const ang = deg * Math.PI / 180
        const x = sun.x * Math.cos(ang) - sun.z * Math.sin(ang)
        const z = sun.x * Math.sin(ang) + sun.z * Math.cos(ang)
        const dir = c.clone().set(x, 0.28, z).normalize()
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
        const xA = up.clone().cross(zA).normalize()
        const yA = zA.clone().cross(xA).normalize()
        const mb = new g.camera.matrixWorld.constructor()
        mb.makeBasis(xA, yA, zA)
        g.ship.root.quaternion.setFromRotationMatrix(mb)
        g.update(1 / 60)
      }
    }
    g.composer.render()
    return { alt: Math.round(g.ship.position.distanceTo(b.holder.position) - (b.groundR || b.dispRadius)), zoom: +(g.planetFill || 0).toFixed(2), camD: Math.round(g.camera.position.distanceTo(g.ship.position)) }
  }
})

for (const [file, alt, deg] of [
  ['docs/45-尺度对比-低轨.png', 90, 12],
  ['docs/46-尺度对比-全行星.png', 700, 22]
]) {
  const info = await page.evaluate(([a, d]) => window.__scaleShot('earth', a, d), [alt, deg])
  await page.waitForTimeout(200)
  await page.screenshot({ path: file })
  console.log(file, JSON.stringify(info))
}
console.log('ERR', JSON.stringify(errs).slice(0, 400))
await browser.close()
