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
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message))

await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1400)
await page.evaluate(() => document.querySelector('button.btn').click())
await page.waitForTimeout(2400)

const report = {}

// ── ① 星际尘埃：巡航速度下必须有可见线段 ─────────────────────────────
report.dust = await page.evaluate(() => {
  const g = window.__game
  g.paused = false
  // 用真实推进建立速度：直接写 velocity 会被 Ship.update 的姿态辅助立刻啃掉
  g.ship.throttle = 1
  if (!g.ship.cruise) g.toggleCruise()
  for (let i = 0; i < 200; i++) g.update(0.016)
  const speedNow = g.ship.velocity.length()
  const p = g.dust.pos
  let maxLen = 0
  let lit = 0
  for (let i = 0; i < g.dust.count; i++) {
    const j = i * 6
    const L = Math.hypot(p[j] - p[j + 3], p[j + 1] - p[j + 4], p[j + 2] - p[j + 5])
    if (L > 8) lit++
    if (L > maxLen) maxLen = L
  }
  const fastVisible = g.dust.mesh.visible
  // 停船后应该收起来，不能留一片静止的噪点
  g.ship.cruise = false
  g.ship.throttle = 0
  g.ship.velocity.set(0, 0, 0)
  g.update(0.016)
  return {
    speed: Math.round(speedNow),
    visible: fastVisible,
    lit,
    maxLen: +maxLen.toFixed(1),
    visibleAtRest: g.dust.mesh.visible
  }
})

// ── ② 武器：锁定 / 开火 / 命中 / 击落 ─────────────────────────────────
report.combat = await page.evaluate(async () => {
  const g = window.__game
  const V = g.ship.position.constructor
  g.ship.velocity.set(0, 0, 0)
  g.ship.root.quaternion.identity()
  g.ship.heat = 30
  g.weapon.heat = 0
  // 在正前方 900 处摆一场交火
  g.spawnSkirmish(900)
  const before = g.skirmish.fighters.length
  // 把敌机摆到机头正前方，方便锁定
  const fwd = g.ship.forward()
  g.skirmish.fighters.forEach((f, i) => {
    f.group.position.copy(g.ship.position)
      .addScaledVector(fwd, 700 + i * 45)
      .add(new V((i % 3 - 1) * 26, (i % 2 ? 1 : -1) * 12, 0))
    f.vel.set(0, 0, 0)
  })

  // 按住左键打 4 秒
  g.pointer.down = true
  let firstLock = false
  let tracersSeen = 0
  for (let i = 0; i < 240; i++) {
    g.update(0.016)
    if (g.weapon.locked) firstLock = true
    tracersSeen = Math.max(tracersSeen, g.skirmish.tracers.filter(t => t.alive && t.faction === 2).length)
  }
  g.pointer.down = false
  const out = {
    fighters: before,
    locked: firstLock,
    shots: g.weapon.shots,
    weaponHeat: +g.weapon.heat.toFixed(2),
    playerTracers: tracersSeen,
    playerKills: g.skirmish.playerKills,
    kills: g.skirmish.kills,
    salvage: g.skirmish.salvage.length,
    aggro: +g.skirmish.playerAggro.toFixed(1),
    hullAfter: Math.round(g.ship.hull)
  }
  return out
})

// ── ③ 回收舱：飞过去能捡到燃料与结构 ──────────────────────────────────
report.salvage = await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  s.fuel = 40
  s.hull = 60
  if (!g.skirmish.salvage.length) g.skirmish._dropSalvage(s.position.clone().addScaledVector(s.forward(), 120))
  // 把船开到回收舱上（上一项战斗留下的那个在几百单位外）
  s.position.copy(g.skirmish.salvage[0].sprite.position)
  const n0 = g.skirmish.salvage.length
  for (let i = 0; i < 12; i++) g.update(0.016)
  return {
    had: n0,
    left: g.skirmish.salvage.length,
    fuel: Math.round(s.fuel),
    hull: Math.round(s.hull),
    count: g.salvageCount,
    alerts: g.state.alerts.map(a => a.text).slice(-3)
  }
})

// ── ④ 岩石撞击：结构掉、速度被啃掉 ───────────────────────────────────
report.impact = await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  s.hull = 100
  s.heat = 30
  // 在船头方向 30 处放一块贴身碎石，然后把船开到它身上
  g.asteroids.rebuildLocalRocks(s.position, s.forward())
  const rock = g.asteroids._localRocks[0]
  s.position.copy(rock.pos)
  s.velocity.set(0, 0, -260)
  g.hitCd = 0
  for (let i = 0; i < 10; i++) g.update(0.016)
  return {
    hull: Math.round(s.hull),
    speed: Math.round(s.velocity.length()),
    rocks: g.asteroids._localRocks.length
  }
})

// ── ⑤ 中弹：敌方曳光能打到玩家 ────────────────────────────────────────
report.hitBack = await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  s.hull = 100
  s.position.set(0, 0, 0)
  s.velocity.set(0, 0, 0)
  s.root.quaternion.identity()
  g.spawnSkirmish(600)
  g.skirmish.playerAggro = 30
  g.dmgCd = 0
  // 直接往玩家身上打一轮：验证「曳光→判定→扣结构」这条链路
  const V = s.position.constructor
  const back = s.forward().clone().multiplyScalar(-700)
  const dir = back.clone().negate().normalize()
  for (let i = 0; i < 6; i++) {
    g.skirmish._spawnTracer(back.clone().add(new V((i - 2.5) * 2, 0, 0)), dir, 0, 3600, 12)
  }
  for (let i = 0; i < 40; i++) g.update(0.016)
  return {
    hull: Math.round(s.hull),
    aggro: +g.skirmish.playerAggro.toFixed(1),
    alerts: g.state.alerts.map(a => a.text).slice(-2)
  }
})

report.errors = errors
fs.writeFileSync(`${OUT}/combat-report.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))

// 截图：一场交火里的开火瞬间
await page.evaluate(() => {
  const g = window.__game
  const s = g.ship
  s.position.set(0, 0, 0)
  s.velocity.set(0, 0, 0)
  s.root.quaternion.identity()
  g.spawnSkirmish(1100)
  g.skirmish.fighters.forEach((f, i) => {
    const a = (i / g.skirmish.fighters.length) * Math.PI * 2
    f.group.position.set(Math.cos(a) * 520, Math.sin(a) * 180, -900 - (i % 2) * 160)
  })
  g.pointer.down = true
  for (let i = 0; i < 90; i++) g.update(0.016)
  g.composer.render()
})
await page.waitForTimeout(200)
await page.evaluate(() => window.__game.composer.render())
await page.screenshot({ path: `${OUT}/combat-fire.png` })

await browser.close()