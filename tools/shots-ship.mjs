import { createRequire } from 'module'
import fs from 'fs'

const require = createRequire(import.meta.url)
const { chromium } = require('D:/sgames/galaxy-cthulhu/node_modules/playwright-core')

const OUT = 'D:/sgames/sun-phantom/docs/qa'
fs.mkdirSync(OUT, { recursive: true })
const EXE = 'C:/Users/huanh/AppData/Local/ms-playwright/chromium-956323/chrome-win/chrome.exe'

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2400)

// 停表：只留相机可以随便摆（主循环 paused 时仍按当前相机渲染）
await page.evaluate(() => {
  const g = window.__game
  g.paused = true
  g.ship.throttle = 0
  g.ship.velocity.set(0, 0, 0)
  g.ship.root.quaternion.identity()
  g.ship.heat = 46
})

const shot = async (name, ox, oy, oz, clipScale = 1, warm = false) => {
  await page.evaluate(({ ox, oy, oz, warm }) => {
    const g = window.__game
    const p = g.ship.position
    const cam = g.camera
    cam.position.set(p.x + ox, p.y + oy, p.z + oz)
    cam.up.set(0, 1, 0)
    cam.lookAt(p.x, p.y + 0.1, p.z)
    cam.updateMatrixWorld(true)
    // 补光跟着相机，保证拍摄角度有正面光；逆光组把补光调到很暗
    g.fillLight.position.copy(cam.position)
    g.fillLight.target.position.copy(p)
    g.fillLight.target.updateMatrixWorld(true)
    g.fillLight.intensity = warm ? 0.35 : 1.35
    g.composer.render()
  }, { ox, oy, oz, warm })
  await page.waitForTimeout(120)
  await page.evaluate(() => window.__game.composer.render())
  const w = Math.round(700 * clipScale)
  const h = Math.round(620 * clipScale)
  await page.screenshot({
    path: `${OUT}/${name}.png`,
    clip: { x: 800 - w / 2, y: 450 - h / 2 - 30, width: w, height: h }
  })
}

// ① 后上方追尾视角（游戏里实际看到的距离）
await shot('ship-chase', 0, 6.5, 22, 1)
// ② 侧前方 45° 顺光（看板缝与铆钉）
await shot('ship-quarter', -12, 6, -9.5, 1)
// ③ 逆光剪影（看金属边缘高光与环境反射）
await shot('ship-rim', 10, 3.5, -11, 1, true)
// ④ 极近特写（面板法线 / 粗糙度分层）
await shot('ship-detail', -6.2, 3.4, -6.0, 1.35)
// ⑤ 正侧（吃水线，看机翼与吊舱）
await shot('ship-side', -15, 2.2, 1.5, 1.05)

const probe = await page.evaluate(() => {
  const g = window.__game
  const m = g.ship.pbr.hull
  let meshes = 0
  g.ship.root.traverse(o => { if (o.isMesh) meshes++ })
  return {
    meshes,
    metalness: m.metalness,
    hasEnvMap: !!m.envMap,
    hasNormalMap: !!m.normalMap,
    hasRoughnessMap: !!m.roughnessMap,
    clearcoat: m.clearcoat,
    envIntensity: m.envMapIntensity
  }
})
console.log(JSON.stringify(probe, null, 2))
await browser.close()