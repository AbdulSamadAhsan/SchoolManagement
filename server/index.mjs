import { sendJson, sendError } from './responses.mjs'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { localBootstrap } from './setup.mjs'
import { openDatabase } from './database.mjs'
import { createApi } from './api.mjs'
import { RequestError } from './validation.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
}

async function serveFile(req, res, path) {
  const missing = new RequestError('Page not found.', 404)
  if (!['GET', 'HEAD'].includes(req.method)) throw missing
  if (path.includes('\0') || path.split('/').some((p) => p.startsWith('.'))) throw missing
  const relative = extname(path) ? path : '/index.html'
  const type = contentTypes[extname(relative)]
  if (!type) throw missing
  const file = await realpath(join(dist, relative)).catch(() => null)
  if (!file?.startsWith(dist + sep) || !(await stat(file)).isFile()) throw missing
  res.setHeader('Content-Type', type)
  res.setHeader(
    'Cache-Control',
    relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
  if (req.method === 'HEAD') return res.end()
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res)
}

export function createSchoolServer({
  demo = process.env.DEMO_MODE !== 'false',
  bootstrap,
  dbPath = process.env.DB_PATH || join(root, '.data', demo ? 'demo.sqlite' : 'school.sqlite'),
  admin = {
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  },
} = {}) {
  if (resolve(dbPath).startsWith(dist + sep)) throw new Error('Store the database outside dist/.')
  const db = openDatabase({ dbPath, demo, admin, bootstrap })
  const api = createApi(db, demo)
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const path = decodeURIComponent(req.url.split('?')[0])
      if (path.startsWith('/api/')) {
        const state = await api(req, res, path)
        sendJson(res, 200, state, req.method === 'GET' && path === '/api/state' ? req : undefined)
      } else await serveFile(req, res, path)
    } catch (error) {
      sendError(res, error)
    }
  })
  server.on('close', () => db.close())
  return server
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000)
  createSchoolServer({ bootstrap: process.env.CLASSWELL_BOOTSTRAP ? undefined : localBootstrap }).listen(
    port,
    '0.0.0.0',
    () => {
      console.log(
        `Classwell is listening on port ${port} (${process.env.DEMO_MODE === 'false' ? 'live' : 'demo'}).`,
      )
    },
  )
}
