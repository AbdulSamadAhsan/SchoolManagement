// Cache only the public shell. The offline library is opt-in and stored separately.
importScripts('/notifications.js')
const version = 'classwell-static-v1'
const fixed = ['/classwell.svg', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']
async function prepare(response) {
  const html = await response.clone().text()
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[a-zA-Z0-9_.-]+)"/g), (m) => m[1])
  if (!assets.length) return
  const cache = await caches.open(version)
  const previous = await cache.match('/')
  if (previous && (await previous.text()) === html) return
  // Do not switch the offline shell until the matching scripts are all ready.
  await cache.addAll([...new Set([...fixed, ...assets])])
  await cache.put('/', response)
}
self.addEventListener('install', (e) =>
  e.waitUntil(
    fetch('/', { cache: 'reload' })
      .then(prepare)
      .then(() => self.skipWaiting()),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith('classwell-static-') && key !== version) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const req = e.request,
    url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return
  // School links use the same public shell. Keep all API requests out of the cache.
  if (url.search && !(req.mode === 'navigate' && /^\?school=[a-z][a-z0-9-]{2,31}$/.test(url.search))) return
  if (req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    const load = fetch(req)
    const saved = load.then((r) => (r.ok ? prepare(r.clone()) : undefined)).catch(() => {})
    e.waitUntil(saved)
    e.respondWith(
      load.catch(async () => (await caches.match('/', { cacheName: version })) || Response.error()),
    )
    return
  }
  if (!fixed.includes(url.pathname) && !/^\/assets\/[\w.-]+\.(?:js|mjs|css|woff2)$/.test(url.pathname)) return
  e.respondWith(
    (async () => {
      const cache = await caches.open(version)
      const saved = await cache.match(req)
      if (saved) return saved
      const live = await fetch(req)
      if (live.ok) await cache.put(req, live.clone()).catch(() => {})
      return live
    })(),
  )
})
