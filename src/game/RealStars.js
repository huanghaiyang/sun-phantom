import * as THREE from 'three'
import { clamp } from './constants.js'
import { skyToWorld, colorFromBV } from './sky.js'

/**
 * 真实恒星层：数据来自 NASA HEASARC 的 Hipparcos 主表（tools/fetch-stars.mjs 抓取）。
 *
 * 每颗星都带真实的赤经 / 赤纬 / 三角视差（→ 距离）/ V 星等 / B−V 色指数：
 *   · 方向严格按赤道坐标还原，再做一次银道坐标旋转，不做随机扰动
 *   · 距离用单调径向压缩（见 sky.js），"谁比谁近"仍然是对的
 *   · 颜色由 B−V 查色带，点径由 V 星等决定
 */
export class RealStars {
  constructor (parent) {
    this.group = new THREE.Group()
    this.group.name = 'real-stars'
    parent.add(this.group)
    this.count = 0
    this.ready = false
    this.sample = []          // 星图用的低密度采样
    this.data = null
  }

  async load () {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}data/hipparcos.json`)
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const json = await res.json()
      this.build(json.stars)
      this.data = json
      this.ready = true
      return json
    } catch (err) {
      console.warn('[RealStars] 真实星表加载失败，退回程序化银河', err)
      return null
    }
  }

  build (stars) {
    const n = stars.length
    const pos = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    const sizes = new Float32Array(n)
    const v = new THREE.Vector3()

    // 可选中 / 可跃迁的完整星表：10000 颗 Hipparcos 星
    this.list = new Array(n)

    for (let i = 0; i < n; i++) {
      const [ra, dec, dist, mag, bv, hip] = stars[i]
      skyToWorld(ra, dec, dist, v)
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z
      const c = colorFromBV(bv)
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
      sizes[i] = clamp(2.3 - (mag + 1.5) * 0.22, 0.4, 2.3)
      if (i % 31 === 0) this.sample.push({ x: v.x, z: v.z, color: c })
      this.list[i] = {
        kind: 'star',
        id: 'hip' + hip,
        hip,
        name: 'HIP ' + hip,
        pos: v.clone(),
        ly: dist,
        mag,
        bv,
        color: c.getHex(),
        radius: 22,
        real: true,
        idx: i
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))

    const mat = new THREE.ShaderMaterial({
      uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
      vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

        attribute float aSize;
        varying vec3 vColor;
        uniform float uPixelRatio;
        void main () {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
	#include <logdepthbuf_vertex>

          gl_PointSize = max(1.0, aSize * uPixelRatio * 1.5);
        }
      `,
      fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

        precision highp float;
        varying vec3 vColor;
        void main () {
	#include <logdepthbuf_fragment>

          vec2 d = gl_PointCoord - vec2(0.5);
          float r = length(d) * 2.0;
          float core = 1.0 - smoothstep(0.0, 0.40, r);
          float halo = (1.0 - smoothstep(0.0, 1.0, r)) * 0.32;
          float spikes = (1.0 - smoothstep(0.0, 0.12, min(abs(d.x), abs(d.y)))) * (1.0 - smoothstep(0.0, 1.0, r)) * 0.26;
          float a = core + halo + spikes;
          if (a < 0.02) discard;
          gl_FragColor = vec4(vColor * (0.78 + a * 0.5), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      blending: THREE.AdditiveBlending
    })

    this.points = new THREE.Points(geo, mat)
    this.points.frustumCulled = false
    this.group.add(this.points)
    this.count = n
  }

  setVisible (v) { this.group.visible = v }
}