// Fonctionnement hors connexion. Ne touche jamais aux données (stockées à part, dans le navigateur).
// Changer CACHE à chaque nouvelle version de l'app.
const CACHE = 'goa1-v4.0.0';
const FILES = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/store.js',
  'js/engine.js',
  'js/dates.js',
  'js/quran.js',
  'js/revision.js',
  'js/seed.js',
  'js/learning.js',
  'js/chapters.js',
  'data/pages.json',
  'data/quran.json',
  'fonts/amiri-quran.woff2',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Texte du Coran et police : ne changent pas, servis depuis le cache (évite de retélécharger 1,3 Mo).
const STATIC = /\/(data\/(quran|pages)\.json|fonts\/amiri-quran\.woff2)$/;

// Le reste : réseau d'abord (pour recevoir les mises à jour), cache si pas de connexion.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (STATIC.test(new URL(e.request.url).pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
    return;
  }
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
