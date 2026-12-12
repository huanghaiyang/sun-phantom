// 导出当前行星贴图原图（earth/mars/mercury/moon）用于排查方块黑块
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')
const fs = require('fs')

const browser = await chromium.launch({
  executablePath: 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2000)

const shots = await page.evaluate(() => {
  const g = window.__game
  const out = {}
  const bodies = g.solarSystem.bodies
  for (const b of bodies) {
    const u = b.mesh.material.uniforms
    const map = u.uMap && u.uMap.value
    if (!map || !map.image) continue
    out[b.data.id] = { w: map.image.width, h: map.image.height }
  }
  // 把地球贴图贴到 DOM 上截一张
  const earth = bodies.find((x) => x.data.id === 'earth')
  const img = earth.mesh.material.uniforms.uMap.value.image
  window.__dump = img
  return out
})
console.log('TEXTURES', JSON.stringify(shots))

// 用 canvas 把 image 还原成 dataURL 再存盘（1024x512）
const dataUrls = await page.evaluate(() => {
  const g = window.__game
  const out = {}
  for (const b of g.solarSystem.bodies) {
    const u = b.mesh.material.uniforms
    const map = u.uMap && u.uMap.value
    if (!map || !map.image || !map.image.width) continue
    const src = map.image
    const c = document.createElement('canvas')
    c.width = src.width
    c.height = src.height
    const ctx = c.getContext('2d')
    ctx.drawImage(src, 0, 0)
    out[b.data.id] = c.toDataURL('image/png')
  }
  return out
})
for (const [id, url] of Object.entries(dataUrls)) {
  const b64 = url.split(',')[1]
  fs.writeFileSync(`docs/qa/tex-${id}.png`, Buffer.from(b64, 'base64'))
  console.log('TEX', id, fs.statSync(`docs/qa/tex-${id}.png`).size)
}
await browser.close()