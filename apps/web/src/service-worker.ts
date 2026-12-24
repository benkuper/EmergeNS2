/// <reference lib="webworker" />
import { build, files, prerendered, version, base } from '$service-worker'
const sw = self as unknown as ServiceWorkerGlobalScope
const key = 'emergens-' + base + '-' + version
const assets = [
  ...build,
  ...files,
  ...prerendered,
  ...'EMERGENS_WORKER_ASSETS'.split('|').map((p) => base + p),
].filter((p) => !p.endsWith('/deployment.json'))
sw.addEventListener('install', (e) => e.waitUntil(caches.open(key).then((c) => c.addAll(assets))))
sw.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith('emergens-' + base + '-') && k !== key) await caches.delete(k)
      await sw.clients.claim()
    })(),
  ),
)
sw.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (u.origin !== sw.location.origin || e.request.method !== 'GET' || !assets.includes(u.pathname))
    return
  e.respondWith(caches.open(key).then(async (c) => (await c.match(u.pathname)) ?? fetch(e.request)))
})
