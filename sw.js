// Service worker: a small helper the browser runs in the background.
// It saves the app's own files (HTML, CSS, JS, icons) so the app still opens with a bad
// connection, and makes the app installable. It never saves your videos or OneDrive data.

// Change this number whenever you change any app file, so phones pick up the new version.
const VERSION = "v3";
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

// Every request for our own files: try the internet first so you always get the newest
// version, and fall back to the saved copy when offline. Anything else (Microsoft,
// OneDrive, videos) is not touched and goes straight to the internet.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && !url.search) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
