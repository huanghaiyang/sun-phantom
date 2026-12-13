import * as THREE from 'three'
import { NOISE_GLSL } from './shaders/noise.glsl.js'

export function createStarfield (scene) {
  const N = 9000
  const geo = new THREE.BufferGeometry()
  const pos = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  const sizes = new Float32Array(N)
  const c = new THREE.Color()

  for (let i = 0; i < N; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(30000 + Math.random() * 30000)
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z
    const t = Math.random()
    if (t > 0.95) c.setHSL(0.07, 0.55, 0.85)          // 橙红巨星
    else if (t > 0.88) c.setHSL(0.58, 0.6, 0.88)      // 蓝白
    else if (t > 0.82) c.setHSL(0.13, 0.4, 0.88)      // 淡金
    else c.setHSL(0.55 + Math.random() * 0.1, 0.2, 0.55 + Math.random() * 0.4)
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
    sizes[i] = 0.55 + Math.pow(Math.random(), 4) * 2.1
  }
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

        gl_PointSize = aSize * uPixelRatio * 1.35;
      }
    `,
    fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

      precision highp float;
      varying vec3 vColor;
      void main () {
	#include <logdepthbuf_fragment>

        vec2 d = gl_PointCoord - vec2(0.5);
        float a = (1.0 - smoothstep(0.08, 0.5, length(d))) * 0.62;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vColor * (0.55 + a * 0.9), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    blending: THREE.AdditiveBlending
  })

  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  scene.add(points)

  // 星云穹顶：整片天空的彩色底噪，永远在一切天体之后。
  // 三组基色由星域（sector.js）实时驱动 —— 飞到不同星区，天空的底色会缓慢换味。
  const domeMat = new THREE.ShaderMaterial({
    uniforms: {
      uA: { value: new THREE.Vector3(0.045, 0.090, 0.200) },
      uB: { value: new THREE.Vector3(0.105, 0.038, 0.150) },
      uC: { value: new THREE.Vector3(0.020, 0.105, 0.115) },
      uBand: { value: 1.0 }
    },
    vertexShader: /* glsl */`#include <common>
#include <logdepthbuf_pars_vertex>

      varying vec3 vDir;
      void main () {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	#include <logdepthbuf_vertex>

      }
    `,
    fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>

      precision highp float;
      varying vec3 vDir;
      uniform vec3 uA;
      uniform vec3 uB;
      uniform vec3 uC;
      uniform float uBand;
      ${NOISE_GLSL}
      float fbm3 (vec3 p) {
        float s = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
        return s;
      }
      void main () {
	#include <logdepthbuf_fragment>

        vec3 d = normalize(vDir);
        float band = exp(-pow(d.y * 2.4, 2.0));
        float n1 = fbm3(d * 2.3 + 3.1);
        float n2 = fbm3(d * 5.7 + 11.7);
        float dust = smoothstep(-0.25, 0.65, n1);
        vec3 c = vec3(0.012, 0.018, 0.044);
        c += uA * dust * (0.45 + 1.25 * band * uBand);
        c += uB * smoothstep(0.15, 0.95, n2) * 1.05;
        c += uC * smoothstep(0.05, 0.95, n1 * 0.5 + n2 * 0.9) * 1.05;
        // 细丝：把星云拉成发光纤维，而不是一层均匀的雾
        float fil = smoothstep(0.52, 0.96, fbm3(d * 11.0 + 53.0));
        c += (uA * 0.55 + uC * 0.45) * fil * band * uBand * 1.15;
        // 暗尘带：把星云切开
        float lane = smoothstep(0.35, -0.10, fbm3(d * 7.5 + 31.0));
        c *= 1.0 - lane * 0.45;
        c *= 0.34 + 1.30 * band * uBand;
        c *= 0.72;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false
  })
  const dome = new THREE.Mesh(new THREE.SphereGeometry(62000, 48, 32), domeMat)
  dome.renderOrder = -200
  dome.frustumCulled = false
  points.add(dome)
  points.userData.dome = dome
  points.userData.domeMat = domeMat

  return points
}