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

// 进入干净的深空拍摄状态：关幻象、清速度、关陀螺故障
const steady = async () => page.evaluate(() => {
  const g = window.__game
  g.phantom.intensity = 0
  g.phantom.targetIntensity = 0
  g.sun.setPhantom(0, 1)
  g.ship.gyroFault = false
  g.ship.angularVelocity.set(0, 0, 0)
  g.ship.velocity.set(0, 0, 0)
  g.ship.throttle = 0
  g.paused = false
})

const warpTo = async (pos, lookAt) => page.evaluate(({ p, l }) => {
  const g = window.__game
  g.ship.position.set(p[0], p[1], p[2])
  const dir = new (g.ship.position.constructor)(l[0] - p[0], l[1] - p[1], l[2] - p[2]).normalize()
  const q = new (g.ship.root.quaternion.constructor)()
  const m = new (g.camera.matrixWorld.constructor)()
  m.lookAt(dir.clone().multiplyScalar(-1), new (g.ship.position.constructor)(0, 0, 0), new (g.ship.position.constructor)(0, 1, 0))
  q.setFromRotationMatrix(m)
  g.ship.root.quaternion.copy(q)
  for (let i = 0; i < 6; i++) g.update(0.016)
  g.composer.render()
}, { p: pos, l: lookAt })

const shot = async (name) => {
  await page.waitForTimeout(250)
  await page.screenshot({ path: `D:/sgames/sun-phantom/docs/qa/${name}.png` })
}

await steady()

// 1) 盘内深空：站在银河盘里朝盘心方向看
await warpTo([0, 700, 26000], [0, 0, 0])
await shot('s1-milkyway-band')

// 2) 天狼星近距（真实坐标换算位置）
const sirius = await page.evaluate(() => {
  const g = window.__game
  const s = g.galaxy.stars.find(x => x.name === '天狼')
  return s.pos.toArray()
})
await warpTo([sirius[0] * 0.72, sirius[1] + 520, sirius[2] * 0.72], sirius)
await shot('s2-sirius-approach')

// 3) 半人马座 α 近距
const cen = await page.evaluate(() => {
  const g = window.__game
  return g.galaxy.stars.find(x => x.name === '半人马座α').pos.toArray()
})
await warpTo([cen[0] * 0.55, cen[1] + 900, cen[2] * 0.55], cen)
await shot('s3-alpha-cen')

// 4) 银河星图
await page.keyboard.press('KeyM')
await page.waitForTimeout(900)
await page.evaluate(() => {
  const g = window.__game
  for (let i = 0; i < 3; i++) g.update(0.016)
  g.composer.render()
})
await shot('s4-gmap')
await page.keyboard.press('KeyM')
await page.waitForTimeout(500)

// 5) 巡航 + 真实星海
await page.evaluate(() => {
  const g = window.__game
  g.ship.cruise = true
  g.ship.throttle = 1
  g.ship.position.set(0, 1200, 32000)
  g.ship.root.quaternion.setFromEuler(new g.ship.root.rotation.constructor(0.02, 3.0, 0))
  for (let i = 0; i < 40; i++) g.update(0.05)
  g.composer.render()
})
await shot('s5-cruise')

await browser.close()
console.log(JSON.stringify({ sirius, cen, errors }, null, 1))