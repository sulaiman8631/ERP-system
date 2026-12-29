// The server writes VERSION and FILES above this line. Only the program's own files are kept here, never company data.
const KEEP = `ledger-${VERSION}`;
addEventListener("install", (e) => e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith("ledger-") && k !== KEEP).map((k) => caches.delete(k)))).then(() => clients.claim())));
addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  // The server first, so that an update shows at once; the kept copy when it does not answer in time.
  e.respondWith((async () => {
    const kept = await caches.match(u.pathname, { cacheName: KEEP });
    try {
      const r = await fetch(e.request, kept && { signal: AbortSignal.timeout(3000) });
      if (r.ok || !kept) return r;
    } catch (x) { if (!kept) throw x; }
    return kept;
  })());
});
