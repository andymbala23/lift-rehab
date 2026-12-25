// Lift & Rehab offline cache. When the app files change, bump VERSION and the same number in fig3d.js?v= (here and in index.html),
// so a new page never runs with an old 3D file.
const VERSION = "lift-rehab-28";
const CORE = ["./", "index.html", "manifest.webmanifest", "icon-180.png", "icon-180.png?v=16", "icon-192.png", "icon-192.png?v=16", "icon-512.png", "fig3d.js?v=28", "athlete.glb", "vendor/three.module.min.js", "vendor/jsm/loaders/GLTFLoader.js", "vendor/jsm/utils/BufferGeometryUtils.js", "vendor/jsm/environments/RoomEnvironment.js"];
self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("lift-rehab-") && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url);
  // Only this app's own files: leave other apps in subfolders (like yaz/) to their own service worker.
  const scope = new URL(self.registration.scope);
  if (u.origin === location.origin && (!u.pathname.startsWith(scope.pathname) || u.pathname.slice(scope.pathname.length).startsWith("yaz/"))) return;
  if (r.mode === "navigate") { // newest page when online (always revalidated), cached copy when offline
    e.respondWith(fetch(r, { cache: "no-cache" }).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put("index.html", copy)); return res; }).catch(() => caches.match("index.html")));
    return;
  }
  if (u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) { // app files and the font
    e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => { if (res.ok || res.type === "opaque") { const copy = res.clone(); caches.open(VERSION).then(c => c.put(r, copy)); } return res; })));
  }
});
