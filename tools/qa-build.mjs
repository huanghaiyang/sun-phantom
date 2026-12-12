import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message))
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(3000)
const out = await page.evaluate(() => {
  const g = window.__game
  return {
    real: g.galaxy.real ? g.galaxy.real.count : 0,
    ready: g.galaxy.realStars.ready,
    stars: g.galaxy.stars.length,
    sirusHip: g.galaxy.stars.find(s => s.name === '天狼').hip,
    warpRange: g.state.warp.range,
    nearest: g.state.nearestStar
  }
})
console.log(JSON.stringify({ out, errors }, null, 1))
await browser.close()