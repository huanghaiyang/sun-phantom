import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.setDefaultTimeout(180000)
const errs = []
page.on('pageerror', e => errs.push(e.message.slice(0, 150)))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2200)
await page.keyboard.press('KeyM')
await page.waitForTimeout(700)
await page.evaluate(() => { const sm = window.__game.starMap; sm.dist = 7e11; sm.distTarget = 7e11; sm.pitch = 0.72 })
await page.waitForTimeout(1600)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/91-h-solar-inset.png' })
const st = await page.evaluate(() => {
  const sm = window.__game.starMap
  return { labels: sm.projectLabels(9).map(l => l.name + '|' + (l.sub || '')), dist: sm.dist }
})
console.log(JSON.stringify(st))
console.log('ERRORS', JSON.stringify(errs.slice(0, 3)))
await browser.close()
