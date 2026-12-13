import io
p = 'src/game/Game.js'
s = io.open(p, encoding='utf-8').read()
if "from './GpuProfile.js'" not in s:
    anchor = "import { DustFlow } from './DustFlow.js'"
    i = s.index(anchor)
    s = s[:i] + "import { GpuProfile } from './GpuProfile.js'\n" + s[i:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
