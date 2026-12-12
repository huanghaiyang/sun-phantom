import * as THREE from 'three'
import { AU, PHANTOM_START_DIST, PHANTOM_TOUCH_DIST, BEACON_DIST, clamp } from './constants.js'

const CHATTER = [
  '舷窗外那颗太阳没有视差。无论我们怎么转向，它都在同一个角度。',
  '星图上太阳的位置是一片空白。空白的形状是圆的。',
  '我把光学观测和射电观测对了一遍。它亮，它有米粒组织，它不反射任何东西。',
  '它在呼吸。周期是 11 分 07 秒。稳定的不应该是一颗太阳。',
  '睡觉前别盯着它看。你会觉得它在等你转向它。'
]

export class Mission {
  constructor (game) {
    this.g = game
    this.reset()
  }

  reset () {
    this.stage = 'drift'
    this.t = 0
    this.collected = 0
    this.stableTimer = 0
    this.queue = []
    this.stageT = 0
    this.nextChatter = 52
    this.warnTimer = 0
    this.hold = new Map()
    this.finished = false
    this.points = []
    this.stationWaypoint = null
    this._said = new Set()
    this._flare = false
    this._echoWarn = false

    // 三个回响点散布在 1.4—2.6 AU 的深空里，不再是"围着太阳转"的阵列
    this.layout = [
      { r: 1.42, daz: 0.95, y: 42, name: '残骸 · 赫尔墨斯号' },
      { r: 1.96, daz: -1.15, y: -30, name: '回声 · 引力波阵列' },
      { r: 2.62, daz: 2.25, y: 26, name: '残骸 · 失联中继' }
    ]
    this.anchorPoints()

    this.g.setObjective('系统重启中', '正在恢复姿态控制供电…')
    this.g.setProgress(0, 3)
    this.g.setPhantomTarget(PHANTOM_START_DIST, 0.42)
  }

  // 以飞船当前位置为基准，重新铺开三个回响点（跃迁后保证可达）
  anchorPoints () {
    const start = this.g.ship.position
    const az0 = Math.atan2(start.z, start.x)
    this.points = this.layout.map((p, i) => {
      const a = az0 + p.daz
      const r = p.r * AU
      const pos = new THREE.Vector3(
        start.x + Math.cos(a) * r,
        start.y + p.y,
        start.z + Math.sin(a) * r
      )
      const old = this.points && this.points[i]
      if (old && old.wp) this.g.removeWaypoint(old.wp)
      return { id: 'echo' + i, pos, name: p.name, collected: false, hold: 0, wp: null }
    })
  }

  // 跃迁后：未采集的回响与信标一起重定位，故事线永远够得着
  onWarp (delta) {
    if (!delta || delta.lengthSq() < 1) return
    if (this.stage === 'survey') {
      for (const p of this.points) {
        if (p.collected) continue
        p.pos.add(delta)
        if (p.wp) p.wp.group.position.copy(p.pos)
      }
    }
    if (this.stage === 'echo' || this.stage === 'choice') {
      const st = this.g.station.group.position
      st.add(delta)
      if (this.stationWaypoint) this.stationWaypoint.group.position.copy(st)
      this.g.stationPos.copy(st)
      this.g.state.stationPos = { x: st.x, y: st.y, z: st.z }
    }
    this.once('warp1', '跃迁场稳定，星图重新对了一遍 —— 那三处回响还在我们旁边。')
  }

  onStarVisit (star) {
    if (this.g.galaxy.visited.size <= 3) {
      const lines = [
        `${star.name}。光谱是标准的，坐标不对 —— 星图上这里本该是空的。`,
        `${star.name}。我们到了。它的光比记忆里暗。`,
        `${star.name}。恒星没有问题，是我们的距离表错了。也许错的是我们。`
      ]
      this.say(lines[this.g.galaxy.visited.size % lines.length])
    }
  }

  // 突入行星大气：每种大气只说一次
  onAtmoEntry (name, id) {
    this.once(`atmo-${id}`, `……大气阻力。${name}的外壳在跟我们做摩擦加热，热流还在往上爬。`)
  }

  say (text, delay = 0) {
    if (delay <= 0) this.g.say('ORPHEUS', text)
    else this.queue.push({ t: this.t + delay, text })
  }

  once (key, text, delay = 0) {
    if (this._said.has(key)) return
    this._said.add(key)
    this.say(text, delay)
  }

  update (dt) {
    this.t += dt
    this.stageT += dt
    this.warnTimer -= dt

    // 延时台词
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i]
      if (this.t >= q.t) {
        this.g.say('ORPHEUS', q.text)
        this.queue.splice(i, 1)
      }
    }

    const ship = this.g.ship
    const state = this.g.state
    const ph = this.g.phantom

    // 仪表异常警告
    if (this.warnTimer <= 0) {
      if (ph && ph.intensity > 0.75) {
        this.g.alert('幻象强度升高 — 仪器读数不可信', 'warn')
        this.warnTimer = 16
      } else if (ship.radiation > 70) {
        this.g.alert('累积剂量偏高 — 建议拉开距离', 'warn')
        this.warnTimer = 20
      } else if (ship.fuel < 16) {
        this.g.alert('推进剂余量低', 'warn')
        this.warnTimer = 14
      }
    }

    switch (this.stage) {
      case 'drift': {
        // 兜底：起始的"陀螺仪故障"只当开场氛围，10 秒后自动校准。
        // 否则玩家一直稳不住姿态就永远背着低阻尼，鼠标手感会一路烂下去。
        if (this.t > 10 && this.g.ship.gyroFault) {
          this.g.ship.gyroFault = false
          this.g.alert('陀螺仪自动校准完成 — 姿态辅助已恢复', 'info')
        }
        if (this.t > 1.6) {
          this.once('d1', '……电源恢复。主计算机只剩三分之一。珀耳塞福涅号，你还在吗。')
        }
        if (this.t > 6.4) {
          this.once('d2', '船在翻滚。先用 RCS 把姿态稳住 —— 鼠标控制俯仰偏航，Q/E 滚转。')
          this.g.setObjective('稳定飞船姿态', '角速度降至 0.12 rad/s 以下')
        }
        if (this.t > 12) {
          this.once('d3', '别急着推油门。深空里没有上下，也没有该去的地方。')
        }
        if (this.t > 17.5) {
          this.once('d4', 'C 键接通巡航推进 —— 星星会被拉成线。按住空格充能跃迁，它能把我们送到最近的恒星。')
        }
        if (state.angularSpeed < 0.12 && this.t > 6) {
          this.stableTimer += dt
          if (this.stableTimer > 2.2) {
            this.stage = 'chart'
            this.stageT = 0
            this.g.ship.gyroFault = false
            this.g.audio.confirm()
            this.g.alert('陀螺仪已锁定 — 姿态辅助恢复', 'info')
            this.say('很好。现在抬头看看舷窗。')
          }
        } else {
          this.stableTimer = 0
        }
        break
      }

      case 'chart': {
        if (this.stageT > 2.2) {
          this.once('c1', '三百二十天前，太阳从所有星图上消失了。不是熄灭，是没了 —— 黄道还在，行星还在，中心是空的。')
        }
        if (this.stageT > 7.6) {
          this.once('c2', '可舷窗外有一颗太阳。它没有视差，不随时间移动。它跟着我们。')
        }
        if (this.stageT > 12.4) {
          this.stage = 'survey'
          this.stageT = 0
          this.anchorPoints()
          this.say('导航计算机是死的，我用星图手动解算。附近有三处微弱信号，去把它们录下来。')
          this.g.setObjective('记录三处深空回响', '靠近标记点并保持 2 秒')
          this.g.setProgress(0, 3)
          for (const p of this.points) {
            p.wp = this.g.addWaypoint(p.pos, p.name, 0x5ce0ff)
          }
          this.g.audio.blip(520, 0.1)
        }
        break
      }

      case 'survey': {
        for (const p of this.points) {
          if (p.collected) continue
          const d = p.pos.distanceTo(ship.position)
          if (d < 70) {
            p.hold += dt
            this.g.setObjective('记录三处深空回响', `${p.name} · 录音中 ${Math.min(100, Math.round(p.hold / 2.2 * 100))}%`)
            if (p.hold >= 2.2) {
              p.collected = true
              this.collected++
              this.g.removeWaypoint(p.wp)
              p.wp = null
              this.g.audio.confirm()
              this.g.setProgress(this.collected, 3)
              if (this.collected === 1) {
                this.say('赫尔墨斯号的残骸。航海日志最后一页只写了一行：太阳不见了。')
                this.say('然后他们全体关掉了舷窗遮光板。', 3.2)
              }
              if (this.collected === 2) {
                this.say('引力波阵列还活着。它在记录一个周期 —— 11 分 07 秒。')
                this.say('这个周期不是太阳的。太阳没有这个频率。', 3.2)
              }
              if (this.collected === 3) {
                this.stage = 'echo'
                this.stageT = 0
                this.g.setObjective('数据完整', '幻象正在变化')
                this.say('第三处只有一台失联中继，天线还指着同一个方向。')
                this.say('……它在看什么？', 2.8)
                this.say('等等。幻象 —— 幻象变大了。', 5.6)
              }
            }
          } else {
            p.hold = 0
          }
        }
        break
      }

      case 'echo': {
        if (this.stageT > 1.2 && !this._echoWarn) {
          this._echoWarn = true
          this.once('e1', '不是我们在靠近它。是它在靠近我们。')
          this.g.setPhantomTarget(0.85 * AU, 1.0)
          this.g.alert('幻象逼近 — 距离持续缩小', 'danger')
        }
        if (this.stageT > 6.6) {
          this.once('e2', '温度读数在飙。舱内 47 度，可船体结构完好 —— 这个热是不存在的。')
        }
        if (this.stageT > 10 && !this._flare) {
          this._flare = true
          this.g.activity.triggerFlare('X')
          this.g.audio.boom(1)
          this.g.shake(1.1, 2.0)
          this.g.alert('幻象耀斑 — 电磁读数溢出', 'danger')
          this.say('它在发光。像一颗真正的恒星那样发光。')
        }
        if (this.stageT > 16.5) {
          this.stage = 'choice'
          this.stageT = 0
          this.stationWaypoint = this.g.addWaypoint(this.g.station.group.position, '空白星图信标', 0x7dffb0)
          this.g.setObjective('做出选择', '转向幻象，或飞向 5.0 AU 外的信标')
          this.say('两条路。转向它，或者飞到 5 个天文单位外的信标，把这段记录发出去。')
          this.say('我不会替你选。', 3.4)
        }
        break
      }

      case 'choice': {
        this.nextChatter -= dt
        if (this.nextChatter <= 0) {
          this.nextChatter = 40 + Math.random() * 30
          this.say(CHATTER[Math.floor(Math.random() * CHATTER.length)])
        }
        const dp = ship.position.distanceTo(this.g.sun.group.position)
        const ds = ship.position.distanceTo(this.g.station.group.position)

        // 朝幻象飞：它会一直接住你，距离一点点被"让"出来
        const toPh = this.g.sun.group.position.clone().sub(ship.position).normalize()
        const closing = ship.velocity.length() > 0.8 ? ship.velocity.clone().normalize().dot(toPh) : 0
        if (closing > 0.55) {
          this.g.setPhantomTarget(
            Math.max(PHANTOM_TOUCH_DIST * 0.6, this.g.phantom.targetDist - dt * 140),
            1
          )
        }

        this.g.setObjective(
          '做出选择',
          `幻象 ${(dp / AU).toFixed(2)} AU · 信标 ${(ds / AU).toFixed(2)} AU`
        )
        if (dp < PHANTOM_TOUCH_DIST) {
          this.stage = 'done'
          this.finished = true
          this.g.finish('embraced')
        } else if (ds < 90) {
          this.stage = 'done'
          this.finished = true
          this.g.finish('returned')
        } else if (ship.fuel <= 0 && ship.velocity.length() < 0.6) {
          this.stage = 'done'
          this.finished = true
          this.g.finish('lost')
        }
        break
      }
    }

    // 兜底：结构归零
    if (!ship.alive && !this.finished) {
      this.finished = true
      this.g.finish('lost')
    }
  }
}