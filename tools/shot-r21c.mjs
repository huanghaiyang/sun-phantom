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
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2000)
await page.click('button.btn')
for (let i = 0; i < 90; i++) {
  if (await page.evaluate(() => !!(window.__game && window.__game.sun))) break
  await page.waitForTimeout(1000)
}
await page.waitForTimeout(3500)

// 光晕纹理本身的分析：这是"斑块/色阶" bug 的根因所在。
// 旧的 canvas 2D 渐变 → 8bit sRGB 纹理，暗部只剩 2~5 级；现在应是 half-float 解析剖面。
const tex = await page.evaluate(() => {
  const g = window.__game
  const m = g.sun.halo.material
  const t = m.map
  const out = { type: t.type, format: t.format, w: t.image && t.image.width, h: t.image && t.image.height }
  out.halfFloat = t.type === 1016
  const d = t.image && t.image.data
  if (d) {
    const hf = (u) => {
      const s = (u & 0x8000) ? -1 : 1
      const e = (u & 0x7c00) >> 10
      const f = u & 0x03ff
      if (e === 0) return s * Math.pow(2, -14) * (f / 1024)
      if (e === 31) return f ? NaN : s * Infinity
      return s * Math.pow(2, e - 15) * (1 + f / 1024)
    }
    const w = t.image.width, h = t.image.height
    const y = Math.floor(h / 2)
    const vals = []
    for (let x = Math.floor(w / 2); x < w; x++) vals.push(hf(d[(y * w + x) * 4 + 3]))
    const uniq = new Set(vals.map((v) => Math.round(v * 8192) / 8192))
    out.levels = vals.length
    out.uniqueAlpha = uniq.size
    out.alphaAt = [vals[0], vals[Math.floor(vals.length / 3)], vals[Math.floor(vals.length * 2 / 3)], vals[vals.length - 1]].map((v) => +v.toFixed(4))
    out.monotonicNonIncreasing = vals.every((v, i) => i === 0 || v <= vals[i - 1] + 1e-6)
  }
  return out
})

console.log('GLOWTEX', JSON.stringify(tex))

// 日冕：把船摆到太阳一侧，分别试 +Z / -Z，哪边能看到日面居中
for (const [dz, file] of [[1, 'r21-sun-a.png'], [-1, 'r21-sun-b.png']]) {
  await page.evaluate(({ dz }) => {
    const g = window.__game
    const p = g.sun.group.getWorldPosition(g.ship.position.clone())
    const d = 0.011 * 3.19e10
    g.ship.position.set(p.x, p.y + d * 0.05, p.z + d * dz)
    if (g.ship.velocity) g.ship.velocity.set(0, 0, 0)
    if (g.ship.lookAt) g.ship.lookAt(p)
  }, { dz })
  await page.waitForTimeout(7000)
  await page.screenshot({ path: OUT + file })
  console.log('shot', file)
}

await browser.close()


