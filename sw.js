/* Budget maison — garde l'appli sur le téléphone pour qu'elle s'ouvre instantanément, même sans réseau.
   La nouvelle version (si elle existe) est téléchargée en arrière-plan et utilisée à l'ouverture suivante.
   Changer VERSION à chaque mise à jour du site. */
var VERSION = 'budget-maison-8.3.0';
var FICHIERS = ['./', 'index.html', 'app.js', 'donnees.js', 'config.js', 'manifest.webmanifest',
  'icones/icone-192.png', 'icones/icone-512.png', 'icones/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FICHIERS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (cles) {
    /* uniquement nos anciennes versions (les autres applis du même site ont leur propre cache) */
    return Promise.all(cles.filter(function (k) { return k.indexOf('budget-maison-') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   /* Google : jamais en cache */
  var cle = req.mode === 'navigate' ? './' : req;
  var cache = caches.open(VERSION);
  var reseau = cache.then(function (c) {
    /* no-cache : toujours la dernière version du site (sans attendre les 10 min de cache de GitHub) */
    return fetch(req.mode === 'navigate' ? url.pathname : req, { cache: 'no-cache' }).then(function (rep) {
      if (rep && rep.ok && rep.type === 'basic') return c.put(cle, rep.clone()).then(function () { return rep; });
      return rep;
    });
  });
  e.waitUntil(reseau.catch(function () {}));
  e.respondWith(cache.then(function (c) { return c.match(cle, { ignoreSearch: req.mode === 'navigate' }); }).then(function (enCache) {
    return enCache || reseau;
  }));
});
