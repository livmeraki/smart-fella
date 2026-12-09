import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { localDatabase, openStore } from './store.mjs'
import { createApi } from './api.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const demo = process.env.SMART_FELLA_DEMO === '1'
const db = openStore(process.env.SMART_FELLA_DB ?? resolve(root, 'data', demo ? 'demo.sqlite' : 'campus.sqlite'))
const api = createApi(localDatabase(db), {
  password: process.env.SMART_FELLA_STAFF_PASSWORD || (demo ? 'smart-fella-demo' : ''),
  demo,
  secureCookie: process.env.SMART_FELLA_SECURE_COOKIE === '1',
})
const development = process.argv.includes('--dev')
const port = Number(process.env.PORT ?? 5173)
const host = process.env.HOST ?? '127.0.0.1'
const dist = resolve(root, 'dist')
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }

if (!development && !existsSync(resolve(dist, 'index.html'))) {
  console.error('Run npm run build before npm start.')
  process.exit(1)
}

let frontend
const server = createServer(async (req, res) => {
  try {
    if (await api(req, res)) return
    if (frontend) return frontend.middlewares(req, res)
    const path = new URL(req.url, 'http://localhost').pathname
    const requested = resolve(dist, '.' + path)
    const exists = requested.startsWith(dist + sep) && existsSync(requested) && statSync(requested).isFile()
    if (!exists && extname(path)) {
      res.writeHead(404).end()
      return
    }
    const file = exists ? requested : resolve(dist, 'index.html')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream')
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  } catch (error) {
    console.error(error)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
})
if (development) {
  const { createServer: vite } = await import('vite')
  frontend = await vite({ root, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' })
}
server.listen(port, host, () => console.log(`Smart Fella listening at http://${host}:${server.address().port}${demo ? ' (demo mode)' : ''}`))
