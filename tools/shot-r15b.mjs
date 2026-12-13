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

// 钉住地球：公转速度 6.4e6 u/s，不钉住的话截图时船早就被甩到星球里面去了
await page.evaluate(() => {
  const g = window.__game
  const b = g.solarSystem.bodies.find(x => x.data.id === 'earth')
  window.__b = b
  window.__P = b.holder.position.clone()
  const origSS = g.solarSystem.update.bind(g.solarSystem)
  g.solarSystem.update = (days, dt) => { origSS(days, dt); b.holder.position.copy(window.__P) }
})

const shot = async (rel, file, terrain = false) => {
  await page.evaluate(({ rel, terrain }) => {
    const g = window.__game
    const b = window.__b
    const V = g.camera.position.constructor
    if (!window.__terrainOff && !terrain) {
      g.terrain.update = () => {}
      g.terrain.hide = () => {}
      g.terrain.takeOver = () => {}
      window.__terrainOff = true
    }
    const dir = new V(0.72, 0.30, 0.62).normalize()
    const place = () => {
      b.holder.position.copy(window.__P)
      g.ship.position.copy(window.__P).add(dir.clone().multiplyScalar(b.radius * rel))
      g.ship.velocity.set(0, 0, 0)
      if (g.gravVel) g.gravVel.set(0, 0, 0)
      const fwd = dir.clone().negate()
      const right = new V().crossVectors(new V(0, 1, 0), fwd).normalize()
      const up = new V().crossVectors(fwd, right).normalize()
      g.ship.root.quaternion.setFromRotationMatrix(new (g.camera.matrixWorld.constructor)().makeBasis(right, up, fwd.negate()))
    }
    window.__place = place
    if (g.clearHeading) g.clearHeading()
    if (!g.__origUpdate) {
      g.__origUpdate = g.update.bind(g)
      g.update = (dt) => { g.__origUpdate(dt); if (window.__place) window.__place() }
    }
    place()
  }, { rel, terrain })
  for (let k = 0; k < 30; k++) await page.evaluate(() => { window.__place(); window.__game.update(1 / 60) })
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/' + file })
  const info = await page.evaluate(() => {
    const g = window.__game, b = window.__b
    return { dist: Math.round(g.ship.position.distanceTo(b.holder.position)), R: Math.round(b.radius), lod: b.lod, meshVis: b.mesh.visible }
  })
  console.log(file, JSON.stringify(info))
}

await shot(3.2, '72-a-earth-3.2R.png')
await shot(1.6, '72-b-earth-1.6R.png')
await shot(1.15, '72-c-earth-1.15R.png')
await browser.close()