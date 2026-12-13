// 银心黑洞交付截图：node tools/shot-bh.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.setDefaultTimeout(180000)
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1500)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2400)

await page.evaluate(() => {
  window.__bhShot = function (dist, dx, dy, dz) {
    const g = window.__game
    const c = g.blackHole.group.position
    const days = g.days
    const dir = new g.camera.position.constructor(dx, dy, dz).normalize()
    for (let i = 0; i < 5; i++) {
      g.days = days
      g.ship.position.copy(c).addScaledVector(dir, dist)
      g.ship.velocity.set(0, 0, 0)
      g.ship.hull = 100
      g.ship.attackWarning = 0
      // 相机朝黑洞：-Z = 指向黑洞，所以 Z 轴取"远离黑洞"的 dir
      const zA = dir.clone()
      const upRef = g.blackHole.uniforms.uAxis.value.clone()
      let yA = upRef.clone().sub(zA.clone().multiplyScalar(upRef.dot(zA)))
      if (yA.lengthSq() < 1e-6) yA = new g.camera.position.constructor(0, 0, 1)
      yA.normalize()
      const xA = yA.clone().cross(zA).normalize()
      const mb = new g.camera.matrixWorld.constructor()
      mb.makeBasis(xA, yA, zA)
      g.ship.root.quaternion.setFromRotationMatrix(mb)
      g.update(1 / 60)
    }
    g.composer.render()
    const st = g.blackHole.state
    return { d: Math.round(st.dist), rs: +(st.dist / st.rs).toFixed(1), vis: g.blackHole.quad.visible }
  }
})

for (const [file, dist, x, y, z] of [
  ['docs/41-银心黑洞.png', 9000, 0.20, 0.30, 0.93],
  ['docs/42-黑洞近观.png', 3800, 0.10, 0.16, 0.98],
  ['docs/43-吸积盘侧影.png', 2450, 0.03, 0.05, 1.0],
  ['docs/44-远距定位.png', 30000, 0.30, 0.20, 0.93]
]) {
  const info = await page.evaluate(([d, a, b, c]) => window.__bhShot(d, a, b, c), [dist, x, y, z])
  await page.waitForTimeout(200)
  await page.screenshot({ path: file })
  console.log(file, JSON.stringify(info))
}
console.log('ERRORS', JSON.stringify(errors))
await browser.close()


