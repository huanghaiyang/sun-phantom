import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(300000)
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(1500)

for (let i = 0; i < 120; i++) {
  const ok = await page.evaluate(() => !!(window.__game && window.__game.spatial && window.__game.spatial.ready))
  if (ok) break
  await page.waitForTimeout(1000)
}
await page.waitForTimeout(2500)

const hudText = await page.evaluate(() => {
  const el = document.querySelector('.hud-right')
  return el ? el.innerText.replace(/\n+/g, ' | ').slice(0, 700) : 'no-hud'
})
console.log('HUD', hudText)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r20-hud.png' })

// N：深空扫描，走三档（最近星系 → 气态巨行星 → 带环行星）
for (let i = 0; i < 3; i++) {
  await page.keyboard.press('n')
  await page.waitForTimeout(1400)
}
const scan = await page.evaluate(() => {
  const g = window.__game
  return { scan: g.spatial.snapshot().scan, view: g.spatialView }
})
console.log('SCAN', JSON.stringify(scan).slice(0, 500))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r20-scan.png' })

// 跃迁到星表恒星：HUD 的最近星系列表与"已探访"要从库里读出来
const jump = await page.evaluate(async () => {
  const g = window.__game
  const target = g.galaxy.allStars().find((s) => s.hip === 37901)
  g.starMapJump(target)
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (g.warp.phase === 'idle' && g.galaxy.visited.has(target.id)) break
  }
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 300))
    if (g.spatialView && g.spatialView.system && g.spatialView.system !== '太阳系') break
  }
  const facets = await fetch('/api/spatial/facets').then((r) => r.json())
  return {
    target: target.name,
    visited: g.galaxy.visited.has(target.id),
    dbVisited: facets.visited,
    ctx: g.systemContext().systemName,
    view: g.spatialView
  }
})
console.log('JUMP', JSON.stringify(jump).slice(0, 500))
// 版面检查：右栏与键位提示是否还在视口内
console.log('BOX', JSON.stringify(await page.evaluate(() => {
  const r = document.querySelector('.hud-right').getBoundingClientRect()
  const k = document.querySelector('.key-hints').getBoundingClientRect()
  return {
    vw: innerWidth, vh: innerHeight,
    right: { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), scroll: document.querySelector('.hud-right').scrollHeight },
    keys: { top: Math.round(k.top), bottom: Math.round(k.bottom), left: Math.round(k.left), right: Math.round(k.right) }
  }
})))
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/r20-arrive.png' })

await browser.close()