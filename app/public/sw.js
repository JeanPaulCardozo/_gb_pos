// Guarda la app en el dispositivo para que abra sin conexión. La API (/api) no pasa por aquí:
// sus datos y la cola de cambios los maneja store.ts.
const CACHE = 'mc-pos'
const WAIT_MS = 3000 // sin internet pero con wifi, la red puede colgarse: pasado esto se usa lo guardado

// La primera carga ocurre antes de que este archivo controle la página: al instalarse se guarda la app completa
// (index.html y los archivos que enlaza), si no, la primera recarga sin red no abriría.
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE)
  const index = await fetch(self.registration.scope, { cache: 'no-cache' })
  const html = await index.clone().text()
  await cache.put(self.registration.scope, index)
  const assets = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)].map((m) => new URL(m[1], self.registration.scope).href)
  await cache.addAll(assets)
  await self.skipWaiting()
})()))
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return
  // primero la red, así siempre llega la versión nueva; sin red, lo último que se guardó
  const network = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)) }
    return res
  })
  const saved = () => caches.match(e.request).then((r) => r ?? (e.request.mode === 'navigate' ? caches.match(self.registration.scope) : undefined))
  const timeout = new Promise((_, fail) => setTimeout(fail, WAIT_MS))
  e.respondWith(Promise.race([network, timeout]).catch(() => saved().then((r) => r ?? network)))
})
