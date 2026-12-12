/** 纯程序化音频（无外部资源） */
export class AudioFX {
  constructor () {
    this.ctx = null
    this.enabled = true
    this.ready = false
  }

  init () {
    if (this.ready) return
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return
      const ctx = new AC()
      this.ctx = ctx

      this.master = ctx.createGain()
      this.master.gain.value = 0.0
      this.master.connect(ctx.destination)

      // 噪声缓冲
      const len = ctx.sampleRate * 2
      const buf = ctx.createBuffer(1, len, ctx.sampleRate)
      const d = buf.getChannelData(0)
      let last = 0
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1
        last = (last + 0.02 * w) / 1.02
        d[i] = last * 3.2
      }
      this.noiseBuf = buf

      // 太阳低频轰鸣
      this.roarGain = ctx.createGain()
      this.roarGain.gain.value = 0.0
      const roarFilter = ctx.createBiquadFilter()
      roarFilter.type = 'lowpass'
      roarFilter.frequency.value = 240
      this.roarGain.connect(roarFilter).connect(this.master)

      const roar = ctx.createBufferSource()
      roar.buffer = buf
      roar.loop = true
      roar.playbackRate.value = 0.45
      roar.connect(this.roarGain)
      roar.start()

      const drone = ctx.createOscillator()
      drone.type = 'sine'
      drone.frequency.value = 42
      const droneGain = ctx.createGain()
      droneGain.gain.value = 0.16
      drone.connect(droneGain).connect(this.roarGain)
      drone.start()

      // 引擎
      this.thrustGain = ctx.createGain()
      this.thrustGain.gain.value = 0
      const thrustFilter = ctx.createBiquadFilter()
      thrustFilter.type = 'bandpass'
      thrustFilter.frequency.value = 420
      thrustFilter.Q.value = 1.1
      this.thrustGain.connect(thrustFilter).connect(this.master)
      const thrust = ctx.createBufferSource()
      thrust.buffer = buf
      thrust.loop = true
      thrust.playbackRate.value = 1.2
      thrust.connect(this.thrustGain)
      thrust.start()
      this.thrustFilter = thrustFilter

      this.master.gain.linearRampToValueAtTime(0.55, ctx.currentTime + 2.5)
      this.ready = true
    } catch (e) {
      console.warn('audio unavailable', e)
    }
  }

  resume () {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume()
  }

  setRoar (level) {
    if (!this.ready) return
    this.roarGain.gain.setTargetAtTime(Math.min(0.9, level), this.ctx.currentTime, 0.5)
  }

  setThrust (thr, boost) {
    if (!this.ready) return
    this.thrustGain.gain.setTargetAtTime(Math.min(1, thr * 0.6 + (boost ? 0.25 : 0)), this.ctx.currentTime, 0.12)
    this.thrustFilter.frequency.setTargetAtTime(340 + thr * 560, this.ctx.currentTime, 0.2)
  }

  blip (freq = 660, dur = 0.09, type = 'square', vol = 0.14) {
    if (!this.ready) return
    const ctx = this.ctx
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = type
    o.frequency.value = freq
    g.gain.setValueAtTime(0, ctx.currentTime)
    g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.01)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur)
    o.connect(g).connect(this.master)
    o.start()
    o.stop(ctx.currentTime + dur + 0.02)
  }

  alarm () {
    this.blip(880, 0.12, 'square', 0.1)
    setTimeout(() => this.blip(660, 0.14, 'square', 0.1), 150)
  }

  confirm () {
    this.blip(520, 0.08, 'sine', 0.1)
    setTimeout(() => this.blip(780, 0.12, 'sine', 0.1), 90)
  }

  boom (power = 1) {
    if (!this.ready) return
    const ctx = this.ctx
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuf
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.setValueAtTime(900 * power, ctx.currentTime)
    f.frequency.exponentialRampToValueAtTime(70, ctx.currentTime + 1.8)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, ctx.currentTime)
    g.gain.linearRampToValueAtTime(0.5 * power, ctx.currentTime + 0.04)
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 2.2)
    src.connect(f).connect(g).connect(this.master)
    src.start()
    src.stop(ctx.currentTime + 2.4)
  }

  dispose () {
    if (this.ctx) {
      try { this.ctx.close() } catch (e) {}
      this.ctx = null
      this.ready = false
    }
  }
}