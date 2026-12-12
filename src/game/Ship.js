import * as THREE from 'three'
import { createShipMaterials } from './ShipMaterials.js'
import {
  AU, SUN_RADIUS, MAX_ACCEL, BOOST_ACCEL, MAX_SPEED, RCS_ACCEL,
  MAX_FUEL, GRAVITY_K, RADIATOR_COOL, OVERHEAT_DAMAGE, TAU, clamp, lerp,
  CRUISE_MAX_SPEED, CRUISE_ACCEL, CRUISE_FUEL
} from './constants.js'

// 程序化生成径向渐变贴图，供引擎尾焰光斑使用（不落盘、不依赖外部资源）
let _glowTex = null
function glowTexture () {
  if (_glowTex) return _glowTex
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0.0, 'rgba(255,255,255,1)')
  g.addColorStop(0.16, 'rgba(198,236,255,0.82)')
  g.addColorStop(0.40, 'rgba(96,186,255,0.30)')
  g.addColorStop(0.72, 'rgba(40,110,190,0.07)')
  g.addColorStop(1.0, 'rgba(10,50,110,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  _glowTex = new THREE.CanvasTexture(canvas)
  _glowTex.colorSpace = THREE.SRGBColorSpace
  return _glowTex
}

// 开发者模式的推进增益（无限推进：燃料不算、加速度与极速放大）
const DEV_ACCEL_GAIN = 3.2
const DEV_SPEED_GAIN = 6.0

export class Ship {
  constructor (scene, renderer) {
    this.root = new THREE.Group()
    scene.add(this.root)

    // PBR 材质组：需要 renderer 烘 PMREM 环境图（金属必须有东西可反射）
    this.pbr = createShipMaterials(renderer)

    this.velocity = new THREE.Vector3()
    this.angularVelocity = new THREE.Vector3()
    this.throttle = 0
    this.fuel = MAX_FUEL
    this.heat = 34
    this.hull = 100
    this.radiation = 0
    this.assist = true
    this.boosting = false
    this.cruise = false
    this.dev = false
    this.alive = true
    this.time = 0
    this.rcsPulse = 0
    this.angularSpeed = 0

    this.build()
  }

  build () {
    const P = this.pbr
    const hullMat = P.hull
    const darkMat = P.dark
    const steelMat = P.steel
    const paintMat = P.paint
    const amberMat = P.amber
    const tileMat = P.tile
    const glassMat = P.glass

    // 主体（车削轮廓，机头朝 -Z）
    const profile = [
      [0.001, 3.30], [0.16, 3.10], [0.34, 2.66], [0.55, 2.05],
      [0.76, 1.30], [0.90, 0.42], [0.94, -0.55], [0.90, -1.45],
      [0.74, -2.35], [0.60, -2.95], [0.50, -3.15], [0.001, -3.18]
    ].map(([r, y]) => new THREE.Vector2(r, y))
    const hullGeo = new THREE.LatheGeometry(profile, 56)
    const hull = new THREE.Mesh(hullGeo, hullMat)
    hull.geometry.rotateX(-Math.PI / 2)
    hull.castShadow = true
    this.root.add(hull)

    // 涂装环带：只保留机尾一圈警示色（整条腰带的涂装在追尾视角里会盖住板缝）
    const bandMat = paintMat.clone()
    bandMat.side = THREE.DoubleSide
    const band = new THREE.Mesh(
      new THREE.LatheGeometry([
        new THREE.Vector2(0.938, 0.02),
        new THREE.Vector2(0.952, -0.28),
        new THREE.Vector2(0.944, -0.44)
      ], 56),
      bandMat
    )
    band.geometry.rotateX(-Math.PI / 2)
    this.root.add(band)

    // 机尾警示环
    const warnRing = new THREE.Mesh(
      new THREE.LatheGeometry([
        new THREE.Vector2(0.930, -1.02),
        new THREE.Vector2(0.916, -1.16)
      ], 56),
      amberMat || paintMat
    )
    warnRing.geometry.rotateX(-Math.PI / 2)
    this.root.add(warnRing)

    // 机头深色隔热瓦
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.1, 32), darkMat)
    nose.rotation.x = -Math.PI / 2
    nose.position.z = -2.85
    this.root.add(nose)

    // 腹部装甲
    const belly = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.22, 3.4), darkMat)
    belly.position.set(0, -0.85, 0.1)
    this.root.add(belly)

    // 座舱
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.62, 28, 18, 0, TAU, 0, Math.PI / 2), glassMat)
    canopy.scale.set(0.86, 0.72, 1.75)
    canopy.position.set(0, 0.48, -1.25)
    this.root.add(canopy)

    // 驾驶舱内灯
    const cockpitLight = new THREE.PointLight(0x54d8ff, 0.5, 6, 2)
    cockpitLight.position.set(0, 0.3, -1.4)
    this.root.add(cockpitLight)

    // 机翼（后掠）：整片翼做成子组，前缘条 / 挂架 / 吊舱都挂在局部坐标里，
    // 免得以后改后掠角时零件错位
    const wingGeo = new THREE.BoxGeometry(3.3, 0.1, 1.25)
    for (const s of [-1, 1]) {
      const wingGrp = new THREE.Group()
      wingGrp.position.set(s * 1.95, -0.1, 0.85)
      wingGrp.rotation.y = s * 0.30
      wingGrp.rotation.z = s * -0.06
      this.root.add(wingGrp)

      const wing = new THREE.Mesh(wingGeo, P.wing)
      wingGrp.add(wing)

      // 前缘：不锈钢条，逆光时是一条亮线，能把机翼从背景里"切"出来
      const strake = new THREE.Mesh(new THREE.BoxGeometry(3.32, 0.055, 0.11), steelMat)
      strake.position.set(0, 0.0, -0.63)
      wingGrp.add(strake)
      // 前缘内侧的深色隔热条
      const heatStrip = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.02, 0.16), tileMat)
      heatStrip.position.set(0, 0.055, -0.52)
      wingGrp.add(heatStrip)
      // 翼根整流罩
      const fillet = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.24, 1.45), hullMat)
      fillet.position.set(-1.32, -0.01, 0.02)
      wingGrp.add(fillet)
      // 翼下挂架 + 吊舱
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.2, 0.46), darkMat)
      pylon.position.set(1.15, -0.13, 0.02)
      wingGrp.add(pylon)
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.86, 14), steelMat)
      pod.rotation.x = Math.PI / 2
      pod.position.set(1.15, -0.28, 0.0)
      wingGrp.add(pod)
      const podNose = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.26, 14), darkMat)
      podNose.rotation.x = -Math.PI / 2
      podNose.position.set(1.15, -0.28, -0.56)
      wingGrp.add(podNose)
      // 翼面检修盖板（凸出一点，掠光时有明暗台阶）
      for (let i = 0; i < 3; i++) {
        const hatch = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.34), paintMat)
        hatch.position.set(-0.55 + i * 0.62, 0.055, 0.36)
        wingGrp.add(hatch)
      }

      const wingTip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 0.5), darkMat)
      wingTip.position.set(1.4, 0.05, 0.43)
      wingGrp.add(wingTip)
      // 翼尖警示色：整条翼尖涂琥珀漆，远看就是一块识别色块
      const tipPaint = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 1.16), amberMat)
      tipPaint.position.set(1.52, 0.058, 0.02)
      wingGrp.add(tipPaint)

      // 翼尖导航灯
      const navColor = s < 0 ? 0xff3344 : 0x33ff88
      this['navLight' + (s < 0 ? 'L' : 'R')] = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 8, 8),
        new THREE.MeshBasicMaterial({ color: navColor })
      )
      this['navLight' + (s < 0 ? 'L' : 'R')].position.set(s * 3.78, 0, 1.32)
      this.root.add(this['navLight' + (s < 0 ? 'L' : 'R')])
    }

    // 散热板：深色金属 + 高温时自发光，法线沿用同一套面板
    this.radiators = []
    const radGeo = new THREE.BoxGeometry(1.95, 0.05, 1.4)
    for (const s of [-1, 1]) {
      const mat = P.dark.clone()
      mat.color = new THREE.Color(0x1e242c)
      mat.metalness = 0.2
      mat.roughness = 0.82
      // 清漆层在大块平面上会变成一整片暖色高光，把板面洗成土黄，必须去掉
      mat.clearcoat = 0
      mat.clearcoatRoughness = 1
      mat.emissive = new THREE.Color(0xff4a10)
      mat.emissiveIntensity = 0
      mat.envMapIntensity = 0.2
      const rad = new THREE.Mesh(radGeo, mat)
      rad.position.set(s * 2.45, 0.17, -0.5)
      rad.rotation.z = s * -0.06
      this.root.add(rad)
      this.radiators.push(mat)
      // 支撑臂
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 5), steelMat)
      arm.rotation.z = Math.PI / 2
      arm.position.set(s * 1.75, 0.12, -0.5)
      this.root.add(arm)
    }

    // 引擎舱
    this.plumes = []
    this.engineDiscs = []
    for (const s of [-1, 1]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.46, 0.9, 20, 1, true), steelMat)
      bell.rotation.x = Math.PI / 2
      bell.position.set(s * 0.52, -0.12, 2.72)
      this.root.add(bell)

      const discMat = new THREE.MeshStandardMaterial({
        color: 0x070d12, metalness: 0.5, roughness: 0.55,
        emissive: new THREE.Color(0x1d6d92), emissiveIntensity: 0.18
      })
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), discMat)
      inner.position.set(s * 0.52, -0.12, 2.62)
      this.root.add(inner)
      this.engineDiscs.push(discMat)

      // 尾焰：面向摄影机的加色光斑（锥体在追尾视角下会堆叠成白团，改用 Sprite）
      const sprMat = new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0x9fd2ec,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0
      })
      const plume = new THREE.Sprite(sprMat)
      plume.position.set(s * 0.52, -0.12, 3.25)
      plume.scale.set(0.9, 0.9, 1)
      this.root.add(plume)
      this.plumes.push({ mat: sprMat, spr: plume })
    }

    // 尾部结构
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.36, 1.0), darkMat)
    tail.position.set(0, 0.28, 2.4)
    this.root.add(tail)

    // 天线 / 传感器桁架
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), steelMat)
    mast.position.set(0, 0.85, 1.5)
    this.root.add(mast)
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 10, 0, TAU, 0, Math.PI / 3),
      new THREE.MeshStandardMaterial({ color: 0xcfd6de, metalness: 0.9, roughness: 0.25, side: THREE.DoubleSide }))
    dish.position.set(0, 1.6, 1.5)
    dish.rotation.x = -0.7
    this.root.add(dish)

    // 细节：舷侧舱门
    for (const s of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.8), darkMat)
      b.position.set(s * 0.9, -0.05, 0.2)
      this.root.add(b)
    }

    // 舷侧灯带（提高暗面可读性）
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x62dcff })
    for (const s of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 2.6), stripMat)
      strip.position.set(s * 0.945, 0.18, -0.2)
      this.root.add(strip)
    }
    const stripTop = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.6), stripMat)
    stripTop.position.set(0, 0.93, 0.4)
    this.root.add(stripTop)

    // ── 硬表面结构件 ──
    // 贴图只能骗到"表面"，轮廓上还必须有真实的凸起、凹槽和螺栓环，
    // 否则在追尾视角里永远是一根光滑的胶囊。
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat)
      m.position.set(x, y, z)
      m.rotation.set(rx, ry, rz)
      this.root.add(m)
      return m
    }

    // 背脊甲板（平板一块，硬表面的"平面"靠它撑住）+ 龙骨 + 环向加强肋
    add(new THREE.BoxGeometry(0.84, 0.16, 2.5), hullMat, 0, 0.78, 0.5)
    add(new THREE.BoxGeometry(0.20, 0.025, 2.4), paintMat, 0, 0.865, 0.5)
    add(new THREE.BoxGeometry(0.30, 0.14, 2.9), darkMat, 0, 0.90, 0.55)
    for (let i = 0; i < 4; i++) {
      add(new THREE.BoxGeometry(0.40, 0.07, 0.08), steelMat, 0, 0.98, -0.55 + i * 0.74)
    }
    // 背脊散热格栅（深色薄片，掠光时形成梳齿状阴影）
    for (let i = 0; i < 6; i++) {
      add(new THREE.BoxGeometry(0.22, 0.02, 0.06), tileMat, 0, 0.99, 1.15 + i * 0.075)
    }

    // 舷侧装甲板：喷涂层 + 裸金属压条
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.05, 0.44, 1.7), paintMat, s * 0.928, 0.02, 0.5, 0, s * 0.045, 0)
      add(new THREE.BoxGeometry(0.05, 0.05, 1.72), steelMat, s * 0.94, 0.245, 0.5, 0, s * 0.045, 0)
      add(new THREE.BoxGeometry(0.04, 0.26, 0.62), darkMat, s * 0.95, 0.2, -0.78, 0, s * 0.05, 0)
      // 舷侧检修口（凹进去一格）
      add(new THREE.BoxGeometry(0.03, 0.16, 0.3), steelMat, s * 0.955, -0.12, -0.35, 0, s * 0.05, 0)
    }

    // RCS 姿态喷口：四组，接在机头两侧
    const nozzleGeo = new THREE.CylinderGeometry(0.05, 0.026, 0.13, 10, 1, true)
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        add(new THREE.BoxGeometry(0.12, 0.12, 0.2), darkMat, sx * 0.6, sy * 0.5, -1.95)
        // 朝外喷（沿 ±X 方向）
        add(nozzleGeo, steelMat, sx * 0.7, sy * 0.5, -1.95, 0, 0, sx * Math.PI / 2)
        // 朝后喷（沿 +Z）
        add(nozzleGeo, steelMat, sx * 0.6, sy * 0.5, -1.83, Math.PI / 2, 0, 0)
      }
    }

    // 发动机安装环（把尾喷管和船体"焊"在一起）
    const ringGeo = new THREE.TorusGeometry(0.375, 0.042, 8, 22)
    for (const s of [-1, 1]) {
      add(ringGeo, steelMat, s * 0.52, -0.12, 2.30)
      add(new THREE.TorusGeometry(0.47, 0.03, 8, 22), steelMat, s * 0.52, -0.12, 3.14)
    }

    // 座舱框架：两道环箍，玻璃弧形靠它读出"厚度"
    for (const cz of [-1.02, -1.62]) {
      const arch = add(new THREE.TorusGeometry(0.5, 0.024, 6, 20, Math.PI), steelMat, 0, 0.47, cz)
      arch.scale.set(1.06, 0.94, 1)
    }

    // 天线鞭
    add(new THREE.CylinderGeometry(0.016, 0.012, 0.95, 6), steelMat, -0.34, 1.18, 1.42, 0, 0, 0.22)
    add(new THREE.CylinderGeometry(0.016, 0.012, 0.7, 6), steelMat, 0.36, 1.12, 1.5, 0, 0, -0.3)

    // 尾部设备舱散热片
    for (let i = 0; i < 4; i++) {
      add(new THREE.BoxGeometry(1.32, 0.02, 0.05), steelMat, 0, 0.475, 2.15 + i * 0.11)
    }

    this.root.scale.setScalar(1.0)
  }

  reset (position, quaternion) {
    this.root.position.copy(position)
    if (quaternion) this.root.quaternion.copy(quaternion)
    this.velocity.set(0, 0, 0)
    this.angularVelocity.set(0, 0, 0)
    this.throttle = 0
    this.fuel = MAX_FUEL
    this.heat = 34
    this.hull = 100
    this.radiation = 0
    this.alive = true
  }

  get position () { return this.root.position }
  get quaternion () { return this.root.quaternion }

  forward () { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.root.quaternion) }

  update (dt, input, env) {
    this.time += dt
    if (!this.alive) return

    const av = this.angularVelocity
    const targetPitch = input.pitch * 1.05
    const targetYaw = input.yaw * 0.85
    const targetRoll = input.roll * 1.55

    if (this.assist && this.gyroFault) {
      // 陀螺仪故障：操纵权限略低、输入时阻尼偏小，手感发飘但必须能操控。
      // 关键在于「松手要停」：没有输入时给强阻尼，否则鼠标停了船还在慢慢转，
      // 玩家会以为方向控制坏了。
      const hasInput = Math.abs(targetPitch) + Math.abs(targetYaw) + Math.abs(targetRoll) > 1e-3
      av.x += targetPitch * dt * 1.15
      av.y += targetYaw * dt * 1.15
      av.z += targetRoll * dt * 1.6
      av.multiplyScalar(1 - dt * (hasInput ? 0.45 : 3.4))
    } else if (this.assist) {
      const k = 1 - Math.exp(-dt * 8.5)   // 5.0 时转向要 200ms 才到位，像隔着水
      av.x = lerp(av.x, targetPitch, k)
      av.y = lerp(av.y, targetYaw, k)
      av.z = lerp(av.z, targetRoll, k)
    } else {
      av.x += targetPitch * dt * 2.6
      av.y += targetYaw * dt * 2.6
      av.z += targetRoll * dt * 3.0
      av.multiplyScalar(1 - dt * 0.12)
    }
    const maxSpin = 2.2
    if (av.length() > maxSpin) av.setLength(maxSpin)
    this.angularSpeed = av.length()

    // 姿态积分
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(av.x * dt, av.y * dt, av.z * dt, 'XYZ'))
    this.root.quaternion.multiply(dq).normalize()

    // 推力：巡航模式使用聚变直冲的更大加速度与更高极速
    const fwd = this.forward()
    const thr = input.brake ? 0 : this.throttle
    let accel = 0
    if (thr > 0.01 && (this.fuel > 0 || this.dev)) {
      accel = this.cruise
        ? CRUISE_ACCEL * (0.22 + 0.78 * thr) + (this.boosting ? 260 : 0)
        : MAX_ACCEL * thr + (this.boosting ? BOOST_ACCEL : 0)
      if (this.dev) accel *= DEV_ACCEL_GAIN
      if (!this.dev) {
        this.fuel = Math.max(0, this.fuel - (
          0.55 + thr * 1.5 + (this.boosting ? 2.2 : 0) + (this.cruise ? CRUISE_FUEL * thr : 0)
        ) * dt)
      }
    }
    if (accel > 0) this.velocity.addScaledVector(fwd, accel * dt)

    // RCS 反推（自动刹车）
    if (input.brake) {
      const sp = this.velocity.length()
      if (sp > 0.5) {
        this.velocity.addScaledVector(this.velocity.clone().normalize(), -Math.min(RCS_ACCEL * dt, sp))
        if (!this.dev) this.fuel = Math.max(0, this.fuel - dt * 1.6)
        this.rcsPulse = 1
      }
    }

    // 深空漫游：没有引力井，飞船靠惯性滑行
    if (GRAVITY_K > 0) {
      const r = this.position.length()
      if (r > SUN_RADIUS) {
        const g = GRAVITY_K / (r * r)
        const pull = this.position.clone().normalize().multiplyScalar(-g * dt)
        this.velocity.add(pull)
      }
    }

    // 飞行辅助：消除侧滑
    if (this.assist && this.velocity.length() > 0.2) {
      const v = this.velocity
      const along = fwd.clone().multiplyScalar(v.dot(fwd))
      const lateral = v.clone().sub(along)
      lateral.multiplyScalar(Math.exp(-dt * 1.6))
      this.velocity.copy(along.add(lateral))
    }

    // 限速：巡航档更高；退出巡航后由"星际介质阻尼"平滑降到常规极速
    const vmax = (this.cruise ? CRUISE_MAX_SPEED : MAX_SPEED) * (this.dev ? DEV_SPEED_GAIN : 1)
    const sp = this.velocity.length()
    if (sp > vmax) this.velocity.setLength(Math.max(vmax, sp - 1500 * dt))
    this.position.addScaledVector(this.velocity, dt)

    // ── 热力 ──
    // 漫游模式：太阳是幻象，不存在真实的 1/r² 辐射压。热负荷改为被"幻象强度"驱动，
    // 表现为仪器与舱内环境随幻象一起升温，但不会再烧穿船体。
    const phan = env.phantom || 0
    const heatIn = 1.6 + phan * 1.7 + (this.cruise && this.throttle > 0.05 ? 2.6 * this.throttle : 0)
    const cool = RADIATOR_COOL * (0.45 + 0.55 * this.heat / 100)
    this.heat += (heatIn - cool) * dt
    this.heat = clamp(this.heat, 0, 130)

    if (phan > 0.15) this.radiation = Math.min(100, this.radiation + phan * dt * 1.1)
    else this.radiation = Math.max(0, this.radiation - dt * 0.35)

    // 开发者模式：燃料/结构/热负荷全部锁死，方便测试与观光
    if (this.dev) {
      this.fuel = MAX_FUEL
      this.hull = 100
      this.heat = Math.min(this.heat, 30)
      this.radiation = 0
    }

    this.hull = clamp(this.hull, 0, 100)
    if (this.hull <= 0) this.alive = false

    // ── 视觉反馈 ──
    const thrVis = accel > 0 ? thr * 0.85 + (this.boosting ? 0.3 : 0) : 0
    for (const p of this.plumes) {
      const target = thrVis * 0.62
      p.mat.opacity = lerp(p.mat.opacity, target, 1 - Math.exp(-dt * 9))
      const flicker = 0.94 + 0.06 * Math.sin(this.time * 47)
      const sc = (0.55 + p.mat.opacity * 2.1) * flicker
      p.spr.scale.set(sc, sc, 1)
    }
    for (const m of this.engineDiscs) {
      m.emissiveIntensity = lerp(m.emissiveIntensity, 0.15 + thrVis * 0.62, 1 - Math.exp(-dt * 8))
    }
    const glow = clamp((this.heat - 50) / 62, 0, 1)
    for (const m of this.radiators) m.emissiveIntensity = glow * 1.1

    // 导航灯闪烁
    const blink = (Math.sin(this.time * 3.4) > 0.6) ? 1 : 0.12
    if (this.navLightL) this.navLightL.material.opacity = blink
    if (this.navLightR) this.navLightR.material.opacity = blink

    this.rcsPulse = Math.max(0, this.rcsPulse - dt * 3)
  }
}