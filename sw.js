// Keeps the app working without signal once it has been opened (street map tiles are not stored).
const V = 'tv-5', FILES = ['./', 'index.html', 'style.css', 'app.js', 'router.js', 'maplibre-gl.js', 'maplibre-gl.css', 'hillshade.jpg', 'manifest.webmanifest', 'data/network.json', 'data/contours.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => { if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request))); });
