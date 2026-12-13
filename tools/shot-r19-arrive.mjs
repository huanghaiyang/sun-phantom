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
page.on('console', m => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2500)
for (let i = 0; i < 60; i++) {
  const n = await page.evaluate(() => (window.__game.galaxy.all ? window.__game.galaxy.all.length : 0))
  if (n > 500) break
  await page.waitForTimeout(500)
}

// 真·跃迁：开星图 → 选中 HIP 37901 → 跃迁
await page.evaluate(() => {
  const g = window.__game
  g.toggleMap()
})
await page.waitForTimeout(1200)
await page.evaluate(() => {
  const g = window.__game
  const t = g.starMap.starTargets().find(s => s.name === 'HIP 37901')
  g.starMap.selected = t
  g.starMap.focus = t.pos.clone()
})
await page.waitForTimeout(800)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r19-map.png' })
await page.evaluate(() => { window.__game.starMapJump() })

for (let i = 0; i < 90; i++) {
  const st = await page.evaluate(() => ({ ph: window.__game.warp.phase, d: Math.round(window.__game.galaxy.nearest(window.__game.ship.position).dist) }))
  if (i % 10 === 0) console.log('warp', st.ph, st.d)
  if (st.ph === 'idle' && st.d < 40000) break
  await page.waitForTimeout(700)
}
await page.waitForTimeout(2000)
const st = await page.evaluate(() => {
  const g = window.__game
  const n = g.galaxy.nearest(g.ship.position)
  return {
    star: n.star.name,
    dist: Math.round(n.dist),
    discVisible: g.galaxy.disc.visible,
    discRadius: g.galaxy.discMat.uniforms.uRadius.value,
    corona: g.galaxy.coronaGlow.visible,
    bodies: g.starSystems.specFor(n.star).planets.length
  }
})
console.log(JSON.stringify(st))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r19-arrive.png' })
await browser.close()