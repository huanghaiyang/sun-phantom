import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const shots = 'D:/sgames/sun-phantom/docs/'
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } })
page.setDefaultTimeout(180000)
const logs = []
page.on('console', m => { if (m.type() === 'error') logs.push('ERR: ' + m.text().slice(0, 200)) })
page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message.slice(0, 200)))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2200)
await page.click('button.btn')
await page.waitForTimeout(4000)

// 悬停在给定倍率半径处，每帧重贴一次（行星在公转）
async function hover (id, rel, file) {
  await page.evaluate(({ id, rel }) => {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const V = g.camera.position.constructor
    const dir = new V().subVectors(new V(0, 0, 0), b.holder.position).normalize()
      dir.y += 0.25
      dir.normalize()
    const place = () => {
      g.ship.position.copy(b.holder.position).add(dir.clone().multiplyScalar(b.radius * rel))
      g.ship.velocity.set(0, 0, 0)
      if (g.gravVel) g.gravVel.set(0, 0, 0)
      // 船头朝向行星
      const fwd = dir.clone().negate()
      const up0 = new V(0, 1, 0)
      const right = new V().crossVectors(up0, fwd).normalize()
      const up = new V().crossVectors(fwd, right).normalize()
      g.ship.root.quaternion.setFromRotationMatrix(
        new (g.camera.matrixWorld.constructor)().makeBasis(right, up, fwd.negate())
      )
    }
    window.__place = place
    if (g.clearHeading) g.clearHeading()
    place()
    // 游戏自带的 rAF 循环每帧都会移动行星，这里包一层保证船始终贴着 3.2R
    if (!g.__origUpdate) {
      g.__origUpdate = g.update.bind(g)
      g.update = (dt) => { g.__origUpdate(dt); if (window.__place) window.__place() }
    }
  }, { id, rel })
  for (let k = 0; k < 24; k++) {
    await page.evaluate(() => { window.__place(); window.__game.update(1 / 60) })
  }
  await page.waitForTimeout(400)
  await page.screenshot({ path: shots + file })
  const info = await page.evaluate(({ id }) => {
    const g = window.__game
    const b = g.solarSystem.bodies.find(x => x.data.id === id)
    const d = g.ship.position.distanceTo(b.holder.position)
    return {
      id, dist: Math.round(d), R: Math.round(b.radius), rel: +(d / b.radius).toFixed(2),
      gravity: g.state.gravity ? { ...g.state.gravity } : null,
      lod: b.lodLevel ?? null,
      alt: document.body.innerText.match(/高度[^\n]*/)?.[0] || ''
    }
  }, { id })
  console.log(file, JSON.stringify(info))
}

await hover('earth', 3.2, '61-scale-earth-3.2R.png')
await hover('earth', 1.25, '62-scale-earth-1.25R.png')
await hover('jupiter', 2.6, '63-scale-jupiter-2.6R.png')
await hover('saturn', 3.4, '64-scale-saturn-3.4R.png')

console.log('LOGS:', logs.slice(0, 8).join(' | ') || 'none')
await browser.close()