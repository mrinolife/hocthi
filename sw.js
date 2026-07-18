/* hocthi sw — stale-while-revalidate: instant load from cache (works offline,
   including in a waiting room or a testing center parking lot), silently
   refetches in the background so the next open gets updates. No version
   bumps or reinstalls needed when files change on the server. */
const CACHE = "hocthi-v1";
const ASSETS = ["./", "index.html", "style.css", "boot.js", "app.js", "progress.js",
                "civics-en.json", "civics-vi.json", "n400.json", "readwrite.json",
                "manifest.webmanifest",
                "icon-180.png", "icon-512.png", "icon-512-maskable.png"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const work = caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request);
    // no-cache: bypass the HTTP cache so a server-side update is actually seen
    const refetch = fetch(e.request, { cache: "no-cache" }).then(async res => {
      if (res && res.ok) await c.put(e.request, res.clone());
      return res;
    }).catch(() => hit);
    // keep the sw alive until the background refresh lands in the cache
    e.waitUntil(refetch.catch(() => {}));
    return { hit, refetch };
  });
  e.respondWith(work.then(({ hit, refetch }) => hit || refetch));
});
