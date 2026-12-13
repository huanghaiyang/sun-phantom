import io
p = 'src/components/Hud.vue'
s = io.open(p, encoding='utf-8').read()
old = '''      <div class="gauge-head" style="margin-top: 10px; justify-content: space-between;">
        <span>{{ s.camMode === 'cockpit' ? '驾驶舱视角' : '外部视角' }}</span>
        <span style="color: rgba(150,200,225,.45)">TAB 切换</span>
      </div>'''
new = '''      <div class="gauge-head" style="margin-top: 9px;">
        <span>图形 / GPU</span>
        <span :style="{ color: s.gpu && s.gpu.software ? '#ff8a7a' : '#7dffb0' }">
          {{ s.gpu ? s.gpu.tier : '—' }}
        </span>
      </div>
      <div class="warp-sky" v-if="s.gpu" :style="{ color: s.gpu.software ? 'rgba(255,150,130,.8)' : 'rgba(160,220,240,.6)' }">
        {{ s.gpu.short }} · {{ s.gpu.ratio }}× · {{ s.gpu.fps }} fps
      </div>
      <div class="gauge-head" style="margin-top: 9px; justify-content: space-between;">
        <span>{{ s.camMode === 'cockpit' ? '驾驶舱视角' : '外部视角' }}</span>
        <span style="color: rgba(150,200,225,.45)">TAB 切换</span>
      </div>'''
assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
