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

// ① 巡航速度流：把尘埃拉成线
await page.evaluate(() => {
  const g = window.__game
  g.paused = false
  g.ship.throttle = 1
  if (!g.ship.cruise) g.toggleCruise()
  for (let i = 0; i < 320; i++) g.update(0.016)
  g.composer.render()
})
await page.waitForTimeout(150)
await page.evaluate(() => window.__game.composer.render())
await page.screenshot({ path: `${OUT}/speed-dust.png` })

// ② 交火：正前方摆一场空战，持续开火定格
await page.evaluate(() => {
  const g = window.__game
  const V = g.ship.position.constructor
  g.ship.cruise = false
  g.ship.throttle = 0.35
  g.ship.velocity.set(0, 0, -120)
  g.ship.root.quaternion.identity()
  g.ship.angularVelocity.set(0, 0, 0)
  g.ship.hull = 100
  g.ship.heat = 40
  g.spawnSkirmish(1500)
  g.skirmish.fighters.forEach((f, i) => {
    const col = (i % 3) - 1
    const row = Math.floor(i / 3)
    f.group.position.copy(g.ship.position).add(new V(
      col * 105 + (row ? 40 : 0),
      (i % 2 ? 1 : -1) * 34 + row * 22,
      -460 - row * 130
    ))
    f.vel.set(0, 0, -30)
  })
  g.pointer.down = true
  // 只推进 0.2 秒：再长战机就飞散了，画面里只剩空星
  for (let i = 0; i < 12; i++) {
    g.weapon.cd = 0
    g.update(0.016)
  }
  g.composer.render()
})
await page.waitForTimeout(150)
await page.evaluate(() => window.__game.composer.render())
await page.screenshot({ path: `${OUT}/combat-fire.png` })

const probe = await page.evaluate(() => {
  const g = window.__game
  return {
    shots: g.weapon.shots,
    locked: g.weapon.locked,
    kills: g.skirmish.kills,
    playerKills: g.skirmish.playerKills,
    dustVisible: g.dust.mesh.visible,
    dustSpeed: Math.round(g.ship.velocity.length())
  }
})
console.log(JSON.stringify(probe, null, 2))
await browser.close()