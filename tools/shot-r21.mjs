import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs/'
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(300000)
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 240)) })

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
for (let i = 0; i < 90; i++) {
  const ok = await page.evaluate(() => !!(window.__game && window.__game.solarSystem && window.__game.solarSystem.bodies.length))
  if (ok) break
  await page.waitForTimeout(1000)
}
await page.waitForTimeout(3000)

const gpu = await page.evaluate(() => window.__game.gpu && window.__game.gpu.snapshot())
console.log('GPU', JSON.stringify(gpu))

const atmo = await page.evaluate(() => {
  const g = window.__game
  const find = (id) => g.solarSystem.bodies.find((b) => b.data.id === id)
  const pick = (id) => {
    const b = find(id)
    if (!b) return { id, missing: true }
    const m = b.atmo && b.atmo.material
    if (!m || !m.uniforms.uTopKm) return { id, atmo: false }
    const u = m.uniforms
    return {
      id, R: +b.radius.toFixed(1), shellR: +u.uAtmoR.value.toFixed(1),
      topKm: u.uTopKm.value, H: +u.uScaleH.value.toFixed(2),
      betaR550: +u.uBetaR.value.y.toFixed(4), mieG: +u.uMieG.value.toFixed(2),
      sky: [u.uSkyRGB.value.x, u.uSkyRGB.value.y, u.uSkyRGB.value.z].map((v) => +v.toFixed(2)),
      cloudTop: u.uCloudTop.value
    }
  }
  return ['earth', 'venus', 'mars', 'jupiter', 'titan'].map(pick)
})
console.log('ATMO', JSON.stringify(atmo))

// 把飞船摆到目标天体附近并朝它看
const shot = async (bodyId, mult, file, waitMs = 5000) => {
  const ok = await page.evaluate(({ bodyId, mult }) => {
    const g = window.__game
    const b = g.solarSystem.bodies.find((x) => x.data.id === bodyId)
    if (!b) return false
    const p = b.holder.getWorldPosition(g.ship.position.clone())
    const d = b.radius * mult
    g.ship.position.set(p.x + d, p.y + d * 0.18, p.z + d * 0.35)
    if (g.ship.velocity) g.ship.velocity.set(0, 0, 0)
    // 船头朝向目标（相机跟随船体朝向）
    if (g.ship.lookAt) g.ship.lookAt(p)
    return { d, r: b.radius }
  }, { bodyId, mult })
  console.log('place', bodyId, JSON.stringify(ok))
  await page.waitForTimeout(waitMs)
  await page.screenshot({ path: OUT + file })
  console.log('shot', file)
}

await shot('earth', 2.4, 'r21-earth-atmo.png', 6000)
await shot('venus', 2.4, 'r21-venus-atmo.png', 5000)
await shot('saturn', 2.2, 'r21-saturn-atmo.png', 5000)
await page.screenshot({ path: OUT + 'r21-sun-glow.png' }); console.log('shot sun default view')

await browser.close()
