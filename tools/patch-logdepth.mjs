// 给所有 /* glsl */ 着色器字符串注入 logdepthbuf chunk，使对数深度缓冲全局一致。
import fs from 'node:fs'
import path from 'node:path'

const dir = 'D:/sgames/sun-phantom/src/game'
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'))
let patched = 0

for (const f of files) {
  const p = path.join(dir, f)
  const src = fs.readFileSync(p, 'utf8')
  if (!src.includes('/* glsl */')) continue
  let out = ''
  let i = 0
  let changed = 0
  const marker = '/* glsl */`'
  while (true) {
    const at = src.indexOf(marker, i)
    if (at < 0) { out += src.slice(i); break }
    const start = at + marker.length
    const end = src.indexOf('`', start)
    if (end < 0) { out += src.slice(i); break }
    let body = src.slice(start, end)

    if (!body.includes('logdepthbuf')) {
      if (body.includes('gl_Position')) {
        const re2 = /gl_Position\s*=[^;]*;/g
        let last = null, mm
        while ((mm = re2.exec(body)) !== null) last = mm
        if (last) {
          const cut = last.index + last[0].length
          body = '#include <common>\n#include <logdepthbuf_pars_vertex>\n' +
                 body.slice(0, cut) + '\n\t#include <logdepthbuf_vertex>\n' + body.slice(cut)
          changed++
        }
      } else if (/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.test(body)) {
        const mm = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(body)
        const cut = mm.index + mm[0].length
        body = '#include <logdepthbuf_pars_fragment>\n' +
               body.slice(0, cut) + '\n\t#include <logdepthbuf_fragment>\n' + body.slice(cut)
        changed++
      }
    }
    out += src.slice(i, start) + body
    i = end
  }
  if (changed) {
    fs.writeFileSync(p, out, 'utf8')
    console.log(`${f}: +${changed}`)
    patched += changed
  }
}
console.log(`total chunks: ${patched}`)