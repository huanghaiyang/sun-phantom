import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } })
page.setDefaultTimeout(180000)
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
await page.waitForTimeout(2500)
await page.keyboard.press('KeyM')
await page.waitForTimeout(1200)

// 逐个隐藏可疑对象，看那块暗三角是谁
for (const name of ['core', 'disk', 'real', 'grid', 'rangeSphere']) {
  await page.evaluate((n) => {
    const sm = window.__game.starMap
    if (sm[n]) sm[n].visible = false
  }, name)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/probe-no-${name}.png` })
  await page.evaluate((n) => {
    const sm = window.__game.starMap
    if (sm[n]) sm[n].visible = true
  }, name)
}
await browser.close()