const CACHE_NAME = 'pe-d-f-shell-v1'
const APP_SHELL_URL = self.registration.scope
const SHELL_ASSETS = [
  APP_SHELL_URL,
  new URL('manifest.webmanifest', APP_SHELL_URL).href,
  new URL('icons/icon-192.svg', APP_SHELL_URL).href,
  new URL('icons/icon-512.svg', APP_SHELL_URL).href,
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((cacheName) => cacheName.startsWith('pe-d-f-') && cacheName !== CACHE_NAME)
            .map((cacheName) => caches.delete(cacheName)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const requestUrl = new URL(request.url)

  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin) {
    return
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      if (request.mode === 'navigate') {
        try {
          const response = await fetch(request)
          if (response.ok) {
            await cache.put(APP_SHELL_URL, response.clone())
          }
          return response
        } catch (erro) {
          const fallback = await cache.match(request) ?? await cache.match(APP_SHELL_URL)
          if (fallback) {
            return fallback
          }
          throw erro
        }
      }

      const cached = await cache.match(request)
      if (cached) {
        return cached
      }

      const response = await fetch(request)
      if (response.ok) {
        try {
          await cache.put(request, response.clone())
        } catch (erro) {
          console.warn('Não foi possível armazenar o recurso do app em cache:', erro)
        }
      }
      return response
    }),
  )
})
