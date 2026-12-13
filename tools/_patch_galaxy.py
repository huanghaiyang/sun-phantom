import re, io
p = 'src/game/Galaxy.js'
s = io.open(p, encoding='utf-8').read()

s = s.replace("""        uRadius: { value: 3000 },
        uTime: { value: 0 },
        uOpacity: { value: 0 }""", """        uRadius: { value: 3000 },
        uQuadScale: { value: 6.0 },
        uTime: { value: 0 },
        uOpacity: { value: 0 }""")

old_corona = """    this.coronaMat = new THREE.SpriteMaterial({
      map: coronaTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      opacity: 0
    })
    this.coronaGlow = new THREE.Sprite(this.coronaMat)
    this.coronaGlow.visible = false
    this.coronaGlow.renderOrder = 1
    this.coronaGlow.frustumCulled = false
    this.group.add(this.coronaGlow)
"""
assert old_corona in s
s = s.replace(old_corona, """    // 日冕已经并进 discMat 的同一张片（DISC_FRAG 里 r>1 的那段）。
    // 保留空引用，避免 update() 里零散的历史代码踩到 undefined。
    this.coronaMat = null
    this.coronaGlow = null
""")
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
