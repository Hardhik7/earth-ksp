const files = BUILD_FILES;
const scope = self.registration.scope;
const prefix = 'earth-flight:' + scope + ':';
const cacheName = prefix + BUILD_VERSION;
const urls = new Set(files.map(file => new URL(file, scope).href));
const entry = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    [...urls].map(url => new Request(url, { cache: 'reload' }))
  )));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name))
  )));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const isEntry = request.mode === 'navigate' && [scope, entry].includes(url.origin + url.pathname);
  if (!isEntry && !urls.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(isEntry ? entry : request.url)) ?? fetch(request)
  ));
});
