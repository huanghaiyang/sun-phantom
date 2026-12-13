import io
p = 'src/game/GlowTexture.js'
s = io.open(p, encoding='utf-8').read()
add = '''
// 太阳外晕：中心挖空（避免把日面糊成白饼），0.185R 处最亮，向外指数衰减
export function sunHaloProfile (r) {
  if (r <= 0.13) return 0
  const t = Math.min(1, Math.max(0, (r - 0.13) / 0.055))
  const rise = t * t * (3 - 2 * t)
  const fall = Math.exp(-(r - 0.185) * 3.6)
  const edge = r < 0.9 ? 1 : 1 - (r - 0.9) / 0.1
  return rise * fall * 0.26 * edge
}

let _sun = null
export function sunHaloTexture () {
  if (!_sun) _sun = radialProfileTexture(sunHaloProfile, 512, [1, 0.84, 0.62])
  return _sun
}
'''
s = s.replace("let _star = null", add + "\nlet _star = null")
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

p = 'src/game/Sun.js'
s = io.open(p, encoding='utf-8').read()
start = s.index("function haloTexture (size = 512) {")
end = s.index("export class Sun")
s = s[:start] + '''// 日面外晕：half-float 解析剖面。8-bit canvas 渐变在 0.01–0.03 这一档
// 只有两三个色阶，叠在深空里就是一圈圈"光晕斑块"。
function haloTexture () {
  return sunHaloTexture()
}

''' + s[end:]
if "from './GlowTexture.js'" not in s:
    idx = s.index("import * as THREE from 'three'")
    idx = s.index('\n', idx) + 1
    s = s[:idx] + "import { sunHaloTexture } from './GlowTexture.js'\n" + s[idx:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
