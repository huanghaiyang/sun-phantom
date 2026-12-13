import * as THREE from 'three'

/**
 * 飞船的金属硬表面 PBR 材质。
 *
 * 关键点不在 metalness 数值，而在「金属必须有东西可反射」：
 * 没有 envMap 的金属在只有方向光的环境里几乎全黑，看上去还不如塑料，
 * 所以这里先用 PMREMGenerator 现场烘一张程序化环境（渐变天空 + 三块面光），
 * 再把面光反射喂给船体的 PBR 材质。
 *
 * 表面贴图全部在 canvas 里逐像素生成：
 *  - 法线：分块面板 + 板缝凹槽 + 铆钉 + 拉丝划痕，用高度场做 Sobel 得到
 *  - 粗糙度：每块板一个独立粗糙度（0.24—0.52），板缝更粗糙，叠细划痕
 */

const SIZE = 512
const PANELS_X = 6
const PANELS_Y = 6

function rng (seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 生成法线图与粗糙度图（两张都返回 CanvasTexture） */
function buildSurfaceMaps () {
  const rnd = rng(20261212)
  const h = new Float32Array(SIZE * SIZE).fill(0.5)
  const r = new Float32Array(SIZE * SIZE).fill(0.4)
  const alb = new Float32Array(SIZE * SIZE).fill(0.72)

  const cw = SIZE / PANELS_X
  const ch = SIZE / PANELS_Y
  const panels = []
  for (let j = 0; j < PANELS_Y; j++) {
    for (let i = 0; i < PANELS_X; i++) {
      panels.push({
        i, j,
        dh: (rnd() - 0.5) * 0.22,          // 板面高低差
        rr: 0.34 + rnd() * 0.26,           // 独立粗糙度（大平板别太低，否则暖光镜面高光会削顶成砂岩色）
        shade: 0.64 + rnd() * 0.22,        // 独立底色（每块板补漆批次不同）
        rivet: rnd() < 0.62,               // 这圈要不要铆钉
        inset: 2 + Math.floor(rnd() * 3)   // 板缝宽度
      })
    }
  }

  // 画板：把每块面板覆盖成自己的高度 / 粗糙度，边框留凹槽
  for (const p of panels) {
    const x0 = Math.round(p.i * cw)
    const x1 = Math.round((p.i + 1) * cw)
    const y0 = Math.round(p.j * ch)
    const y1 = Math.round((p.j + 1) * ch)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const edge = Math.min(x - x0, x1 - x - 1, y - y0, y1 - y - 1)
        const k = y * SIZE + x
        if (edge < p.inset) {
          // 板缝：深凹槽 + 粗糙 + 一条暗线（暗线让板缝在环境反射里也保持硬边）
          h[k] = 0.5 - 0.19
          r[k] = 0.74
          alb[k] = 0.26
        } else if (edge < p.inset + 2) {
          // 倒角过渡：面板边缘微微翘起，硬表面的"厚度感"全在这里
          const t = (edge - p.inset) / 2
          h[k] = 0.5 + p.dh * t * 1.2
          r[k] = p.rr * 0.85 + 0.12
          alb[k] = p.shade * (0.86 + 0.14 * t)
        } else {
          h[k] = 0.5 + p.dh
          r[k] = p.rr
          alb[k] = p.shade
        }
      }
    }

    // 铆钉：沿板缝内侧一圈小凸点
    if (p.rivet) {
      const step = 9
      const inset = p.inset + 3
      const dot = (cx, cy) => {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const d = Math.sqrt(dx * dx + dy * dy)
            if (d > 2.2) continue
            const x = cx + dx
            const y = cy + dy
            if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue
            const k = y * SIZE + x
            const b = (1 - d / 2.2) * 0.16
            h[k] += b
            r[k] = Math.max(0.08, r[k] - b * 0.9)
            alb[k] = Math.min(0.96, alb[k] + b * 0.7)
          }
        }
      }
      for (let x = x0 + inset; x < x1 - inset; x += step) {
        dot(x, y0 + inset)
        dot(x, y1 - 1 - inset)
      }
      for (let y = y0 + inset; y < y1 - inset; y += step) {
        dot(x0 + inset, y)
        dot(x1 - 1 - inset, y)
      }
    }
  }

  // 拉丝与划痕：细长条压在板面上，让金属不是纯平的
  for (let s = 0; s < 140; s++) {
    const y0 = Math.floor(rnd() * SIZE)
    const x0 = Math.floor(rnd() * SIZE)
    const len = 20 + Math.floor(rnd() * 150)
    const deep = rnd() < 0.3
    for (let i = 0; i < len; i++) {
      const x = (x0 + i) % SIZE
      const y = (y0 + Math.floor(Math.sin(i * 0.08) * 1.2) + SIZE) % SIZE
      const k = y * SIZE + x
      h[k] += deep ? -0.035 : 0.012
      r[k] = Math.min(0.9, r[k] + (deep ? 0.16 : 0.05))
      alb[k] = Math.max(0.12, alb[k] - (deep ? 0.09 : 0.02))
    }
  }

  // 高频细噪声（金属微观面），幅度必须很小，否则法线会变成砂纸
  for (let i = 0; i < h.length; i++) h[i] += (rnd() - 0.5) * 0.012

  // 高度场 → 法线
  const nCanvas = document.createElement('canvas')
  nCanvas.width = nCanvas.height = SIZE
  const nCtx = nCanvas.getContext('2d')
  const nImg = nCtx.createImageData(SIZE, SIZE)
  const strength = 3.4
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const xl = (x - 1 + SIZE) % SIZE
      const xr = (x + 1) % SIZE
      const yu = (y - 1 + SIZE) % SIZE
      const yd = (y + 1) % SIZE
      const dx = (h[y * SIZE + xr] - h[y * SIZE + xl]) * strength
      const dy = (h[yd * SIZE + x] - h[yu * SIZE + x]) * strength
      let nx = -dx
      let ny = -dy
      let nz = 1
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
      nx /= l; ny /= l; nz /= l
      const o = (y * SIZE + x) * 4
      nImg.data[o] = (nx * 0.5 + 0.5) * 255
      nImg.data[o + 1] = (ny * 0.5 + 0.5) * 255
      nImg.data[o + 2] = (nz * 0.5 + 0.5) * 255
      nImg.data[o + 3] = 255
    }
  }
  nCtx.putImageData(nImg, 0, 0)
  const normal = new THREE.CanvasTexture(nCanvas)
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping
  normal.anisotropy = 4

  // 粗糙度图（灰度，three 用 G 通道；三通道写一样就兼容）
  const rCanvas = document.createElement('canvas')
  rCanvas.width = rCanvas.height = SIZE
  const rCtx = rCanvas.getContext('2d')
  const rImg = rCtx.createImageData(SIZE, SIZE)
  for (let i = 0; i < r.length; i++) {
    const v = Math.max(0, Math.min(1, r[i])) * 255
    const o = i * 4
    rImg.data[o] = v
    rImg.data[o + 1] = v
    rImg.data[o + 2] = v
    rImg.data[o + 3] = 255
  }
  rCtx.putImageData(rImg, 0, 0)
  const rough = new THREE.CanvasTexture(rCanvas)
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping
  rough.anisotropy = 4

  // 反照率：板与板的补漆批次差 + 板缝暗线 + 铆钉亮点 + 油污
  const aCanvas = document.createElement('canvas')
  aCanvas.width = aCanvas.height = SIZE
  const aCtx = aCanvas.getContext('2d')
  const aImg = aCtx.createImageData(SIZE, SIZE)
  for (let i = 0; i < alb.length; i++) {
    // 低频污渍：用坐标做一点正弦斑驳，比纯随机更像真实积垢
    const x = i % SIZE
    const y = (i / SIZE) | 0
    const grime = 1 - 0.06 * (0.5 + 0.5 * Math.sin(x * 0.035 + y * 0.021))
    // 0.86：金属的 F0 不能太亮。太阳那盏暖光是不衰减的（强度 2.3），
    // 反照率一高红通道就先削顶，整艘船会变成砂岩色。
    const v = Math.max(0, Math.min(1, alb[i] * grime * 0.94)) * 255
    const o = i * 4
    aImg.data[o] = v
    aImg.data[o + 1] = Math.min(255, v * 1.02)
    // 蓝通道刻意抬高：太阳那盏暖光很硬，金属平板会被染成砂岩色，
    // 反照率往冷里偏一点，正午侧才能拉回中性枪灰。
    aImg.data[o + 2] = Math.min(255, v * 1.08)
    aImg.data[o + 3] = 255
  }
  aCtx.putImageData(aImg, 0, 0)
  const albedo = new THREE.CanvasTexture(aCanvas)
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping
  albedo.colorSpace = THREE.SRGBColorSpace
  albedo.anisotropy = 4

  return { normal, rough, albedo }
}

/** 程序化环境：渐变天穹 + 三块面光，烘成 PMREM 供金属反射 */
function buildEnvMap (renderer) {
  const scene = new THREE.Scene()

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(50, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>

        varying vec3 vP;
        void main () { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	#include <logdepthbuf_vertex>
 }
      `,
      fragmentShader: `#include <logdepthbuf_pars_fragment>

        varying vec3 vP;
        void main () {
	#include <logdepthbuf_fragment>

          vec3 d = normalize(vP);
          float up = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
          // 不是"黑色太空"，而是船所处的星云环境：金属反射的就是它。
          // 环境太黑时，PBR 金属只会变成一块黑铁，板缝再细也看不见。
          vec3 low = vec3(0.05, 0.07, 0.11);
          vec3 mid = vec3(0.24, 0.33, 0.48);
          vec3 top = vec3(0.10, 0.19, 0.36);
          vec3 c = mix(low, mid, smoothstep(0.30, 0.62, up));
          c = mix(c, top, smoothstep(0.62, 1.0, up));
          // 一条横贯的星云亮带：金属表面因此有一条连续的高光带
          float band = exp(-pow((d.y - 0.06) * 5.0, 2.0));
          c += vec3(0.16, 0.20, 0.28) * band;
          gl_FragColor = vec4(c, 1.0);
        }
      `
    })
  )
  scene.add(sky)

  const panel = (hex, power, x, y, z, size) => {
    const mat = new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide })
    mat.color.multiplyScalar(power)   // >1 = HDR，反射里才有"过曝的灯"
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat)
    m.position.set(x, y, z)
    m.lookAt(0, 0, 0)
    scene.add(m)
  }
  panel(0xfff0dd, 1.3, 30, 15, 16, 18)    // 暖补光（很低，只留一点暖边）
  panel(0x9fdcff, 2.4, -28, 7, -14, 15)   // 主冷光：太空环境的基本盘
  panel(0xd8c6ff, 0.9, 8, -26, -8, 17)    // 下方紫色反弹

  const pmrem = new THREE.PMREMGenerator(renderer)
  const rt = pmrem.fromScene(scene, 0.045)
  pmrem.dispose()
  scene.traverse(o => {
    if (o.isMesh) {
      o.geometry.dispose()
      o.material.dispose()
    }
  })
  return rt.texture
}

let _cache = null

/** 同一张图按不同密度平铺（clone 共享 image，只是 repeat 不同） */
function tiled (tex, rx, ry) {
  const t = tex.clone()
  t.needsUpdate = true
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(rx, ry)
  t.anisotropy = 4
  return t
}

/** 船体材质组；只烘一次，重启游戏复用 */
export function createShipMaterials (renderer) {
  if (_cache) return _cache
  const { normal, rough, albedo } = buildSurfaceMaps()
  const env = renderer ? buildEnvMap(renderer) : null

  // 船壳：面板密一些（2 × 1.5），钢件更密（3 × 2），否则板缝在追尾视角里糊成一片
  const hullNormal = tiled(normal, 2, 1.5)
  const hullRough = tiled(rough, 2, 1.5)
  const hullAlbedo = tiled(albedo, 2, 1.5)
  const darkNormal = tiled(normal, 2, 1.5)
  const darkRough = tiled(rough, 2, 1.5)
  const darkAlbedo = tiled(albedo, 2, 1.5)
  const steelNormal = tiled(normal, 3, 2)
  const steelAlbedo = tiled(albedo, 3, 2)

  // 船壳：枪灰金属。基色压暗是关键 —— 0xd9e3ee 那种近白在 ACES + Bloom 下会整片过曝，
  // 金属的高光反而读不出来。
  const hull = new THREE.MeshPhysicalMaterial({
    color: 0xcdd8e6,
    map: hullAlbedo,
    metalness: 0.78,
    roughness: 1,
    roughnessMap: hullRough,
    normalMap: hullNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    envMap: env,
    envMapIntensity: 1.3,
    clearcoat: 0.16,
    clearcoatRoughness: 0.45
  })

  // 深色结构：石墨 / 阳极氧化，略哑
  const dark = new THREE.MeshPhysicalMaterial({
    color: 0x39424e,
    map: darkAlbedo,
    metalness: 0.84,
    roughness: 1,
    roughnessMap: darkRough,
    normalMap: darkNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    envMap: env,
    envMapIntensity: 0.6,
    clearcoat: 0.26,
    clearcoatRoughness: 0.3
  })

  // 抛光不锈钢：发动机、液压、天线
  const steel = new THREE.MeshStandardMaterial({
    color: 0xe6edf6,
    map: steelAlbedo,
    metalness: 1.0,
    roughness: 0.22,
    normalMap: steelNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    envMap: env,
    envMapIntensity: 1.25
  })

  // 喷涂色块：介电（没有金属度）+ 厚清漆，和裸金属形成对比
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0x14454f,
    metalness: 0.12,
    roughness: 0.34,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMap: env,
    envMapIntensity: 0.5,
    normalMap: hullNormal,
    normalScale: new THREE.Vector2(0.55, 0.55)
  })

  // 琥珀色警示漆（翼尖、检修口）
  const amber = new THREE.MeshPhysicalMaterial({
    color: 0xc2662a,
    metalness: 0.15,
    roughness: 0.38,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMap: env,
    envMapIntensity: 0.7
  })

  // 座舱玻璃：低粗糙 + 强清漆，靠环境反射读出弧度
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x050d14,
    metalness: 0.95,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMap: env,
    envMapIntensity: 0.8,
    emissive: new THREE.Color(0x071c26),
    emissiveIntensity: 0.2
  })

  // 隔热瓦：粗糙、几乎不反光
  const tile = new THREE.MeshStandardMaterial({
    color: 0x23282f,
    metalness: 0.22,
    roughness: 0.8,
    normalMap: tiled(normal, 2.4, 1.8)
  })

  // 机翼蒙皮：复合材料 + 喷涂，故意压低金属度。
  // 平板机翼如果也用纯金属，正对暖光时会整片变成土黄色镜面，机翼就"消失"了。
  const wing = new THREE.MeshPhysicalMaterial({
    color: 0x59667a,
    map: tiled(albedo, 1.6, 1.2),
    metalness: 0.42,
    roughness: 0.52,
    normalMap: tiled(normal, 1.6, 1.2),
    normalScale: new THREE.Vector2(1.0, 1.0),
    clearcoat: 0.18,
    clearcoatRoughness: 0.3,
    envMap: env,
    envMapIntensity: 0.7
  })

  _cache = { hull, dark, steel, paint, amber, glass, tile, wing, normal, rough, env }
  return _cache
}





