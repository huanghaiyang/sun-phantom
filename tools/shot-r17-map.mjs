import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)) })
page.on('pageerror', e => errs.push('PAGEERROR ' + e.message.slice(0, 200)))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2200)
await page.click('button.btn')
await page.waitForTimeout(3000)

// 1) 打开星图
await page.keyboard.press('KeyM')
await page.waitForTimeout(1500)
let info = await page.evaluate(() => {
  const g = window.__game
  const sm = g.starMap
  return {
    open: sm.open,
    sprites: sm.starSprites.size,
    planets: sm.planetSprites.size,
    camDist: Math.round(sm.dist),
    labels: sm.projectLabels(8).length,
    stateHasMap: !!g.state.starMap
  }
})
console.log('MAP', JSON.stringify(info))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/90-a-starmap.png' })

// 2) 把光标挪到某颗恒星在屏幕上的位置（用 pickAt 反查），再点它 → 跃迁
const target = await page.evaluate(() => {
  const g = window.__game
  const sm = g.starMap
  // 找一个离视口中心最近的恒星，直接算它的屏幕坐标
  const w = window.innerWidth, h = window.innerHeight
  let best = null, bd = 1e18
  for (const s of g.galaxy.stars) {
    const p = s.pos.clone().project(sm.camera)
    if (p.z > 1) continue
    const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h
    const d = (x - w / 2) ** 2 + (y - h / 2) ** 2
    if (d < bd) { bd = d; best = { name: s.name, x, y } }
  }
  return best
})
console.log('NEAREST', JSON.stringify(target))
await page.mouse.move(target.x, target.y)
await page.waitForTimeout(500)
info = await page.evaluate(() => {
  const g = window.__game
  return { hover: g.starMap.hover ? g.starMap.hover.name : null, ui: g.state.starMap && g.state.starMap.hover ? g.state.starMap.hover.name : null }
})
console.log('HOVER', JSON.stringify(info))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/90-b-starmap-hover.png' })

// 3) 点击选中 + 空格跃迁
await page.mouse.down()
await page.mouse.up()
await page.waitForTimeout(400)
await page.keyboard.press('Space')
await page.waitForTimeout(2500)
info = await page.evaluate(() => {
  const g = window.__game
  return {
    open: g.starMap.open,
    phase: g.warp.phase,
    jumps: g.state.jumps,
    fuel: Math.round(g.ship.fuel),
    dist: Math.round(g.ship.position.length()),
    lastJump: g.state.lastJump
  }
})
console.log('JUMP', JSON.stringify(info))
await page.waitForTimeout(2500)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/90-c-after-jump.png' })

// 4) 近地轨道投送：拿地球试
info = await page.evaluate(() => {
  const g = window.__game
  const earth = g.solarSystem.bodies.find(b => b.data.id === 'earth')
  const before = g.ship.position.distanceTo(earth.holder.position)
  g.jumpToLowOrbit({ kind: 'planet', body: earth, name: earth.data.name, cost: 6 })
  const after = g.ship.position.distanceTo(earth.holder.position)
  return {
    beforeAU: +(before / 3.19e10).toFixed(3),
    rel: +(after / earth.radius).toFixed(3),
    altKm: Math.round((after - earth.radius) * 0.0046875),
    speed: Math.round(g.ship.velocity.length()),
    alert: (g.state.alerts || []).slice(-1).map(a => a.text)
  }
})
console.log('LOWORBIT', JSON.stringify(info))
await page.waitForTimeout(1200)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/90-d-low-orbit.png' })

console.log('ERRORS', JSON.stringify(errs.slice(0, 6)))
await browser.close()