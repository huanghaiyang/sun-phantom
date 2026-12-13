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
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' })
await page.waitForTimeout(2500)
await page.click('button.btn')
await page.waitForTimeout(2000)

// 幻象太阳每帧会自己跑位：拍图时先冻结它，把太阳钉在原点
await page.evaluate(() => {
  const g = window.__game
  g.placePhantom = () => {}
  g.sun.group.position.set(0, 0, 0)
  g.sun.setVisualScale(1)
})

const shots = [
  ['r18-05-sun-3r', 3.2, 0.75],
  ['r18-05-sun-8r', 8.0, 0.45],
  ['r18-05-sun-20r', 20.0, 0.25]
]
for (const [name, mult, act] of shots) {
  await page.evaluate(({ mult, act }) => {
    const g = window.__game
    g.sun.setVisualScale(1)
    const R = 1.485e8
    const dir = new (g.ship.position.constructor)(0.66, 0.30, 0.69).normalize()
    g.ship.position.copy(dir).multiplyScalar(R * mult)
    g.ship.velocity.set(0, 0, 0)
    g.gravVel.set(0, 0, 0)
    const fwd = new (g.ship.position.constructor)(0, 0, 0).sub(g.ship.position).normalize()
    g.ship.root.quaternion.copy(g.aimQuaternion(fwd))
    if (g.sun.activity !== undefined) g.sun.activity = act
    g.sun.setPhantom(1, 0.6)
  }, { mult, act })
  await page.waitForTimeout(2600)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/${name}.png` })
  console.log('shot', name)
}
await browser.close()