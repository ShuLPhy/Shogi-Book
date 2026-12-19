/* All app files belong to one release. scripts/prepare-release.mjs stamps this value. */
const CACHE_REVISION = '578bb8cd65604ee2be83';
const BASE = new URL('./', self.location.href);
const CACHE_PREFIX = `joseki-note:${encodeURIComponent(BASE.pathname)}:`;
const CACHE_NAME = CACHE_PREFIX + CACHE_REVISION;
const ASSETS = [
  'index.html', 'styles.css', 'pwa.css', 'manifest.webmanifest',
  'js/app.js', 'js/engine.js', 'js/model.js', 'js/kif.js', 'js/record-import.js', 'js/clipboard-import.js', 'js/seed.js', 'js/move-history.js',
  'js/graph-export.js', 'js/graph-report.js', 'js/graph-layout.js', 'js/pwa.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon-64.png',
].map(path => new URL(path, BASE).href);
const ASSET_SET = new Set(ASSETS);
const INDEX = new URL('index.html', BASE).href;

function withinScope(url) {
  return url.origin === BASE.origin && url.pathname.startsWith(BASE.pathname);
}

async function validateAsset(response, url) {
  if (!response.ok || response.redirected || ['opaque', 'opaqueredirect'].includes(response.type)) {
    throw new Error('App asset unavailable: ' + new URL(url).pathname);
  }
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const path = new URL(url).pathname;
  if (path.endsWith('.html')) {
    if (type !== 'text/html' || !(await response.clone().text()).includes('name="joseki-app" content="notebook"')) {
      throw new Error('Expected the app shell, not a sign-in or error page.');
    }
  } else if (path.endsWith('.js')) {
    if (!/^(?:text|application)\/(?:javascript|ecmascript|x-javascript)$/.test(type)) throw new Error('Expected JavaScript.');
  } else if (path.endsWith('.css')) {
    if (type !== 'text/css') throw new Error('Expected CSS.');
  } else if (path.endsWith('.webmanifest')) {
    if (!['application/manifest+json', 'application/json', 'text/plain', 'application/octet-stream'].includes(type)) throw new Error('Expected a manifest.');
    const manifest = await response.clone().json();
    if (manifest.name !== '将棋研究帳' || manifest.start_url !== './') throw new Error('Unexpected app manifest.');
  } else if (path.endsWith('.png')) {
    if (type !== 'image/png') throw new Error('Expected a PNG icon.');
  } else if (path.endsWith('.svg') && type !== 'image/svg+xml') throw new Error('Expected an SVG icon.');
  return response;
}

async function prepareCache() {
  // Download and validate everything before writing. A failed install leaves the old release usable.
  const responses = await Promise.all(ASSETS.map(async url => {
    const response = await fetch(new Request(url, {cache:'reload', credentials:'same-origin', redirect:'error'}));
    return validateAsset(response, url);
  }));
  try {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(responses.map((response, i) => cache.put(ASSETS[i], response)));
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

async function cacheReady() {
  if (!(await caches.has(CACHE_NAME))) return false;
  const cache = await caches.open(CACHE_NAME);
  return (await Promise.all(ASSETS.map(url => cache.match(url)))).every(Boolean);
}

async function appWindows() {
  const clients = await self.clients.matchAll({type:'window', includeUncontrolled:true});
  return clients.filter(client => {
    try {return withinScope(new URL(client.url));} catch {return false;}
  });
}

self.addEventListener('install', event => {
  event.waitUntil(prepareCache());
  // An update waits. Only the explicit update action below can replace an open app.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
    for (const client of await appWindows()) client.postMessage({type:'JOSEKI_PWA_READY', revision:CACHE_REVISION});
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!withinScope(url)) return;
  const isHome = request.mode === 'navigate' && (url.pathname === BASE.pathname || url.pathname === new URL(INDEX).pathname);
  const key = isHome ? INDEX : url.href;
  if (!isHome && !ASSET_SET.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(key);
    if (cached) return cached;
    // If the OS removed stored files, allow an online launch. Recovery is done as a complete bundle.
    return fetch(request);
  })());
});

self.addEventListener('message', event => {
  const port = event.ports?.[0];
  if (!port || !event.source?.url) return;
  try {if (!withinScope(new URL(event.source.url))) return;} catch {return;}
  const reply = value => port.postMessage(value);
  if (event.data?.type === 'JOSEKI_PWA_STATUS') {
    event.waitUntil(cacheReady().then(ready => reply({ok:true, ready, revision:CACHE_REVISION, scope:BASE.href})).catch(() => reply({ok:false, ready:false})));
  } else if (event.data?.type === 'JOSEKI_PWA_ACTIVATE') {
    event.waitUntil((async () => {
      // Do not switch another tab to new code while it may still be saving or editing.
      if ((await appWindows()).some(client => client.id !== event.source.id)) {
        reply({ok:false, reason:'other-windows'});
        return;
      }
      if (!(await cacheReady())) {reply({ok:false, reason:'not-ready'}); return;}
      await self.skipWaiting();
      reply({ok:true});
    })().catch(() => reply({ok:false, reason:'activation-failed'})));
  } else if (event.data?.type === 'JOSEKI_PWA_REPAIR') {
    event.waitUntil((async () => {
      // Repair an evicted cache only from exactly the same published release.
      const response = await fetch(new Request(new URL('sw.js', BASE), {cache:'no-store', credentials:'same-origin', redirect:'error'}));
      if (!response.ok || response.redirected) throw new Error('Unavailable');
      const source = await response.text();
      const revision = source.match(/const CACHE_REVISION = ['"]([^'"]+)['"]/);
      if (revision?.[1] !== CACHE_REVISION) {reply({ok:false, reason:'new-release'}); return;}
      await prepareCache();
      reply({ok:true, ready:true, revision:CACHE_REVISION});
    })().catch(() => reply({ok:false, reason:'repair-failed'})));
  }
});
