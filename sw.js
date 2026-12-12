// Service worker: a small helper the browser runs in the background.
// It saves the app's own files (HTML, CSS, JS, icons) so the app still opens with a bad
// connection, and makes the app installable. It never saves your videos or OneDrive data.

// Change this number whenever you change any app file, so phones pick up the new version.
const VERSION = "v20";
const CACHE = `app-${VERSION}`;

const APP_FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css",
  "js/config.js",
  "js/api.js",
  "js/app.js",
  "icons/logo.svg",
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

// Every request for our own files: try the internet first so you always get the newest
// version. If it takes more than 3 seconds (slow mobile data) or fails (offline), use the
// saved copy; the download keeps going in the background and updates the saved copy.
// Anything else (Microsoft, OneDrive, videos) is not touched and goes straight to the internet.
let slowUntil = 0; // for 30 s after a slow answer, use saved copies straight away

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  let saving = Promise.resolve();
  const network = fetch(event.request).then((response) => {
    if (response.ok && !url.search) {
      const copy = response.clone();
      saving = caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  });
  event.waitUntil(network.then(() => saving).catch(() => {}));

  event.respondWith(
    (async () => {
      const saved = await caches.match(event.request, { ignoreSearch: true });
      // Already found the connection slow a moment ago: don't wait again for each file.
      if (saved && Date.now() < slowUntil) return saved;
      const tooSlow = new Promise((resolve) => setTimeout(resolve, 3000));
      const fast = await Promise.race([network.catch(() => null), tooSlow]);
      if (fast) return fast;
      if (saved) slowUntil = Date.now() + 30000;
      return saved || network; // nothing saved: keep waiting for the internet
    })()
  );
});
