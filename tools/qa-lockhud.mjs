import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2500)

// 把船摆到天狼星前方并朝向它，然后按住空格锁定
const info = await page.evaluate(() => {
  const g = window.__game
  const s = g.galaxy.stars.find(x => x.name === '天狼')
  const V = g.ship.position.constructor
  const p = new V(s.pos.x * 0.8 + 600, s.pos.y + 300, s.pos.z * 0.8 + 600)
  g.ship.position.copy(p)
  const dir = s.pos.clone().sub(p).normalize()
  const m = new (g.camera.matrixWorld.constructor)()
  m.lookAt(dir.clone().negate(), new V(0, 0, 0), new V(0, 1, 0))
  g.ship.root.quaternion.setFromRotationMatrix(m)
  g.phantom.intensity = 0
  g.phantom.targetIntensity = 0
  g.sun.setPhantom(0, 1)
  for (let i = 0; i < 4; i++) g.update(0.016)
  const f = g.ship.forward()
  const dots = g.galaxy.stars
    .map(x => ({ n: x.name, d: +x.pos.clone().sub(p).normalize().dot(f).toFixed(3) }))
    .sort((a, b) => b.d - a.d).slice(0, 3)
  return { pos: p.toArray().map(v => Math.round(v)), fwd: f.toArray().map(v => +v.toFixed(3)), dots }
})
await page.keyboard.down('Space')
await page.waitForTimeout(700)
const lock = await page.evaluate(() => ({
  target: window.__game.state.warp.target,
  targetHip: window.__game.state.warp.targetHip,
  targetSky: window.__game.state.warp.targetSky,
  targetRealLy: window.__game.state.warp.targetRealLy,
  targetLy: window.__game.state.warp.targetLy,
  hud: document.querySelector('.warp-sky') ? document.querySelector('.warp-sky').textContent.trim() : null
}))
await page.keyboard.up('Space')
await page.evaluate(() => window.__game.composer.render())
await page.keyboard.down('Space')
await page.waitForTimeout(400)
const el = await page.$('.hud-left')
if (el) await el.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/s6-lock-hud.png' })
await page.keyboard.up('Space')
await browser.close()
console.log(JSON.stringify({ info, lock, errors }, null, 1))