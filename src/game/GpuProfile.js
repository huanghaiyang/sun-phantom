/**
 * GPU 档位与自适应分辨率。
 *
 * 为什么要单独一层：
 *   1. 明确把 WebGL 上下文要成"高性能 GPU"（`powerPreference: 'high-performance'`），
 *      双显卡笔记本上这条直接决定是核显还是独显渲染；
 *   2. 部分环境（远程桌面、虚拟机、无头浏览器）会静默回落到 SwiftShader/llvmpipe，
 *      画面能出但帧率是软的 —— 这里探测出来并在 HUD 里点名，不再让玩家猜；
 *   3. 大质量行星系 + 1 万颗星 + 大气散射壳叠在一起，帧时间波动很大，
 *      固定 pixelRatio 要么糊要么卡。这里用滚动帧时间做动态分辨率，
 *      目标 16.7ms，掉帧先降分辨率、恢复后再悄悄升回去。
 */

const TIER = {
  ultra: { label: 'ULTRA', ratio: 1.0, aa: true },
  high: { label: 'HIGH', ratio: 0.9, aa: true },
  medium: { label: 'MED', ratio: 0.8, aa: true },
  low: { label: 'LOW', ratio: 0.7, aa: false },
  basic: { label: 'SOFT', ratio: 0.62, aa: false }
}

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|angle \(google/i

export class GpuProfile {
  constructor (canvas, { targetMs = 16.7 } = {}) {
    this.canvas = canvas
    this.targetMs = targetMs
    this.maxRatio = Math.min(window.devicePixelRatio || 1, 1.75)
    this.scale = 1
    this.ratio = this.maxRatio
    this.avgMs = 16.7
    this.samples = 0
    this.acc = 0
    this.cooldown = 0
    this.software = false
    this.vendor = '未知'
    this.renderer = '未知'
    this.tier = 'high'
    this.dprCap = this.maxRatio
    this.probe()
  }

  probe () {
    try {
      // 用一块临时 canvas 探测：绝不能碰游戏自己的 canvas ——
      // 先 getContext 会让随后 WebGLRenderer 的 attributes（antialias / logdepth）失效
      const probe = document.createElement('canvas')
      probe.width = probe.height = 4
      const gl = probe.getContext('webgl2') || probe.getContext('webgl')
      if (!gl) {
        this.tier = 'basic'
        this.software = true
        this.renderer = '无 WebGL 上下文'
        return
      }
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      if (ext) {
        this.vendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '未知')
        this.renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '未知')
      } else {
        this.vendor = String(gl.getParameter(gl.VENDOR) || '未知')
        this.renderer = String(gl.getParameter(gl.RENDERER) || '未知')
      }
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048
      this.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
      const soft = SOFTWARE_RE.test(this.renderer) || /swiftshader/i.test(this.vendor)
      this.software = soft
      if (soft) this.tier = 'basic'
      else if (this.maxTex >= 16384 && /rtx|radeon rx|apple m[1-9]|arc a/i.test(this.renderer)) this.tier = 'ultra'
      else if (this.maxTex >= 8192) this.tier = 'high'
      else this.tier = 'medium'
      const lose = gl.getExtension('WEBGL_lose_context')
      if (lose) lose.loseContext()
    } catch (e) {
      this.tier = 'medium'
    }
    const conf = TIER[this.tier] || TIER.high
    this.scale = conf.ratio
    this.dprCap = Math.min(this.maxRatio, this.tier === 'basic' ? 1 : 2)
    this.ratio = Math.max(0.55, this.dprCap * this.scale)
  }

  /** 每帧调用：滚动平均帧时间 → 调整渲染分辨率 */
  tick (dtMs) {
    const ms = Math.min(120, Math.max(1, dtMs))
    this.acc += ms
    this.samples++
    if (this.samples >= 20) {
      this.avgMs = this.avgMs * 0.6 + (this.acc / this.samples) * 0.4
      this.acc = 0
      this.samples = 0
      this.cooldown -= 1
      if (this.cooldown <= 0) this.rebalance()
    }
  }

  rebalance () {
    const cap = this.dprCap
    let next = this.ratio
    if (this.avgMs > this.targetMs * 1.35 && this.ratio > 0.5) {
      next = Math.max(0.5, this.ratio - 0.08)
      this.cooldown = 4
    } else if (this.avgMs < this.targetMs * 0.72 && this.ratio < cap) {
      next = Math.min(cap, this.ratio + 0.05)
      this.cooldown = 6
    }
    if (Math.abs(next - this.ratio) > 0.001) {
      this.ratio = next
      this.onChange && this.onChange(this.ratio)
    }
  }

  get fps () {
    return this.avgMs > 0 ? Math.round(1000 / this.avgMs) : 0
  }

  get shortName () {
    const r = this.renderer
      .replace(/ANGLE \(([^)]*)\)/i, '$1')
      .replace(/Direct3D11 vs_\d+_\d+ ps_\d+_\d+/i, 'D3D11')
      .replace(/\s+/g, ' ')
      .trim()
    return r.length > 46 ? r.slice(0, 44) + '…' : r
  }

  snapshot () {
    return {
      tier: TIER[this.tier] ? TIER[this.tier].label : this.tier,
      tierId: this.tier,
      vendor: this.vendor,
      renderer: this.renderer,
      short: this.shortName,
      software: this.software,
      webgl2: !!this.webgl2,
      ratio: +this.ratio.toFixed(2),
      fps: this.fps,
      ms: +this.avgMs.toFixed(1)
    }
  }
}