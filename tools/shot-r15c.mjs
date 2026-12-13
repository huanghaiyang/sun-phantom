import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1200, height: 700 } })
page.setDefaultTimeout(180000)
page.on('console', m => { if (m.type() === 'error') console.log('ERR', m.text().slice(0, 200)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2200)
await page.click('button.btn')
await page.waitForTimeout(2500)

// 冻结天文时钟：行星不再每帧跑 6e6 单位，船才能稳稳停在 3.2R
await page.evaluate(() => {
  const g = window.__game
  const orig = g.update.bind(g)
  g.update = (dt) => { const d = g.days; orig(dt); g.days = d }
})

const shot = async (id, rel, file) => {
  await page.evaluate(({ id, rel }) => {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const V = g.camera.position.constructor
    const dir = new V().subVectors(new V(0, 0, 0), b.holder.position).normalize()
    dir.y += 0.22
    dir.normalize()
    g.ship.position.copy(b.holder.position).add(dir.clone().multiplyScalar(b.radius * rel))
    g.ship.velocity.set(0, 0, 0)
    if (g.gravVel) g.gravVel.set(0, 0, 0)
    const fwd = dir.clone().negate()
    const right = new V().crossVectors(new V(0, 1, 0), fwd).normalize()
    const up = new V().crossVectors(fwd, right).normalize()
    g.ship.root.quaternion.setFromRotationMatrix(new (g.camera.matrixWorld.constructor)().makeBasis(right, up, fwd.negate()))
    if (g.clearHeading) g.clearHeading()
    window.__b = b
  }, { id, rel })
  await page.waitForTimeout(1200)
  await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/' + file })
  const info = await page.evaluate(() => {
    const g = window.__game, b = window.__b
    return { dist: Math.round(g.ship.position.distanceTo(b.holder.position)), R: Math.round(b.radius), rel: +(g.ship.position.distanceTo(b.holder.position) / b.radius).toFixed(2), lod: b.lod, atmo: b.atmo.visible }
  })
  console.log(file, JSON.stringify(info))
}

await shot('earth', 3.2, '73-a-earth-3.2R.png')
await shot('earth', 1.45, '73-b-earth-1.45R.png')
await shot('saturn', 3.6, '73-c-saturn-3.6R.png')
await shot('jupiter', 2.4, '73-d-jupiter-2.4R.png')
await browser.close()