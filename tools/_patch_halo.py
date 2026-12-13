import io
p = 'src/game/PlanetVisual.js'
s = io.open(p, encoding='utf-8').read()
start = s.index("let haloTexCache = null")
end = s.index("export function createHalo")
new_block = """import { limbGlowTexture } from './GlowTexture.js'

/* 行星外晕贴图：half-float 解析剖面（原来的 8-bit canvas 会在暗部拉出同心色阶）。
   内沿仍对齐球轮廓（贴图半径 0.769R），外沿在 r=1 之前收到 0。 */
let haloTexCache = null
export function haloTexture () {
  if (haloTexCache) return haloTexCache
  haloTexCache = limbGlowTexture()
  return haloTexCache
}

"""
s = s[:start] + new_block + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('patched')
