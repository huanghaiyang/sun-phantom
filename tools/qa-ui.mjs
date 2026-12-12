import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
const errs = []
page.on('pageerror', e => errs.push(String(e)))
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()) })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/ui-intro.png' })
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2200)
await page.keyboard.press('Escape')
await page.waitForTimeout(600)
const overflow = await page.evaluate(() => {
  const el = document.querySelector('.controls')
  const scr = document.querySelector('.screen-inner')
  return {
    ctlH: el.getBoundingClientRect().height,
    innerH: scr.getBoundingClientRect().height,
    winH: innerHeight,
    scrollH: document.documentElement.scrollHeight
  }
})
await page.screenshot({ path: 'D:/sgames/sun-phantom/docs/qa/ui-pause.png' })
await browser.close()
console.log(JSON.stringify({ overflow, errs }, null, 1))