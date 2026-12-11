// Service worker: a small helper the browser runs in the background.
// It saves the app's own files (HTML, CSS, JS, icons) so the app opens instantly,
// even on a slow connection. It never saves your videos or OneDrive data.

// Change this number whenever you change any app file, so phones pick up the new version.
const VERSION = "v2";
const CACHE = `app-${VERSION}`;

const APP_FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css",
  "js/config.js",
  "js/vendor/msal-browser.min.js",
  "js/auth.js",
  "js/graph.js",
  "js/app.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

// First install: download and save the app files.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

// New version: delete the old saved files.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Every request: our own files come from the cache, but we also fetch a fresh copy in the
// background for next time ("stale while revalidate"). Anything else (Microsoft, OneDrive,
// videos) goes straight to the internet.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  // Sign-in comes back with ?code=... in the address: always load that fresh.
  if (url.search || url.hash) return;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const fresh = fetch(event.request)
        .then((response) => {
          if (response.ok) cache.put(event.request, response.clone());
          return response;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
