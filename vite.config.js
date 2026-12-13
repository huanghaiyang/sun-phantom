import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

/**
 * 空间向量库中间件（LanceDB）
 *
 * 挂在 Vite dev / preview 上，游戏用同一套 HTTP 接口：
 *   GET  /api/spatial/stats
 *   POST /api/spatial/ingest     十万条天体一次性入库（命中缓存则跳过）
 *   POST /api/spatial/nearest    按 vector 做 ANN 近邻 + SQL 过滤
 *   POST /api/spatial/update     单行字段更新（visited）
 *   GET  /api/spatial/facets     按 kind 分组计数
 *
 * 只在 Node 端存在：构建产物里没有它，游戏会自动降级为本地线性检索。
 */
function spatialDb () {
  const readJson = (req) => new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > 160 * 1024 * 1024) { reject(new Error('payload too large')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })

  const send = (res, code, obj) => {
    res.statusCode = code
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj))
  }

  const handler = async (req, res) => {
    const route = (req.url || '/').split('?')[0]
    try {
      const db = await import('./server/spatial-db.mjs')
      if (route === '/stats' && req.method === 'GET') return send(res, 200, await db.stats())
      if (route === '/facets' && (req.method === 'GET' || req.method === 'POST')) return send(res, 200, await db.facets())
      if (route === '/ingest' && req.method === 'POST') return send(res, 200, await db.ingest(await readJson(req)))
      if (route === '/nearest' && req.method === 'POST') return send(res, 200, await db.nearest(await readJson(req)))
      if (route === '/update' && req.method === 'POST') return send(res, 200, await db.update(await readJson(req)))
      return send(res, 404, { ok: false, error: 'unknown route ' + route })
    } catch (e) {
      return send(res, 500, { ok: false, error: e && e.message ? e.message : String(e) })
    }
  }

  return {
    name: 'sun-phantom-spatial-db',
    configureServer (server) { server.middlewares.use('/api/spatial', handler) },
    configurePreviewServer (server) { server.middlewares.use('/api/spatial', handler) }
  }
}

export default defineConfig({
  base: './',
  plugins: [vue(), spatialDb()],
  server: { port: 5173, host: '127.0.0.1' },
  build: { outDir: 'dist', assetsInlineLimit: 0 }
})