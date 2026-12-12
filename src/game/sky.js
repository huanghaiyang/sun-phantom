import * as THREE from 'three'
import {
  REAL_STAR_RMAX, REAL_STAR_DMAX, REAL_STAR_P,
  GALACTIC_POLE_RA, GALACTIC_POLE_DEC, clamp
} from './constants.js'

/**
 * 天球坐标 → 世界坐标。
 *
 * 1) 赤道坐标转单位向量：x = cosδcosα, y = sinδ, z = cosδsinα
 * 2) 距离做单调压缩 r = RMAX · (d/DMAX)^P
 * 3) 用「银河北极 → +Y」的四元数把整个天球转到银道坐标系，
 *    这样银道面正好落在游戏的水平面(XZ)上，程序化银河盘与真实星位才能对上。
 */
const DEG = Math.PI / 180

const poleVec = new THREE.Vector3(
  Math.cos(GALACTIC_POLE_DEC * DEG) * Math.cos(GALACTIC_POLE_RA * DEG),
  Math.sin(GALACTIC_POLE_DEC * DEG),
  Math.cos(GALACTIC_POLE_DEC * DEG) * Math.sin(GALACTIC_POLE_RA * DEG)
).normalize()

// 把银河北极转到 +Y：银道面 → XZ 水平面
export const SKY_QUAT = new THREE.Quaternion().setFromUnitVectors(poleVec, new THREE.Vector3(0, 1, 0))

// B−V 色指数 → RGB（O/B 蓝白 → A 白 → G 黄 → K 橙 → M 红）
const BV_RAMP = [
  [-0.35, 0x9bb8ff], [-0.15, 0xaec6ff], [0.00, 0xc6d8ff],
  [0.20, 0xe2ecff], [0.40, 0xf6f8ff], [0.60, 0xfff6ea],
  [0.85, 0xffe9c8], [1.10, 0xffd49a], [1.40, 0xffb877],
  [1.80, 0xff9a63], [2.40, 0xff8154]
].map(([bv, hex]) => ({ bv, c: new THREE.Color(hex) }))

export function colorFromBV (bv) {
  const list = BV_RAMP
  if (bv <= list[0].bv) return list[0].c.clone()
  for (let i = 1; i < list.length; i++) {
    if (bv <= list[i].bv) {
      const a = list[i - 1]
      const b = list[i]
      const t = clamp((bv - a.bv) / (b.bv - a.bv), 0, 1)
      return a.c.clone().lerp(b.c, t)
    }
  }
  return list[list.length - 1].c.clone()
}

const _v = new THREE.Vector3()

export function skyToWorld (raDeg, decDeg, distLy, out = new THREE.Vector3()) {
  const ra = raDeg * DEG
  const dec = decDeg * DEG
  const cd = Math.cos(dec)
  const r = REAL_STAR_RMAX * Math.pow(clamp(distLy / REAL_STAR_DMAX, 0, 1), REAL_STAR_P)
  out.set(cd * Math.cos(ra) * r, Math.sin(dec) * r, cd * Math.sin(ra) * r)
  return out.applyQuaternion(SKY_QUAT)
}

// 只取方向（不压缩距离），给远景用途
export function skyDirection (raDeg, decDeg, out = new THREE.Vector3()) {
  const ra = raDeg * DEG
  const dec = decDeg * DEG
  const cd = Math.cos(dec)
  return out.set(cd * Math.cos(ra), Math.sin(dec), cd * Math.sin(ra)).applyQuaternion(SKY_QUAT)
}

// 世界半径 → 真实光年（压缩的逆运算，用于 HUD 显示"距离 xx ly"）
export function worldToLy (r) {
  const n = clamp(r / REAL_STAR_RMAX, 0, 1)
  return REAL_STAR_DMAX * Math.pow(n, 1 / REAL_STAR_P)
}

export { _v as tmpVec }