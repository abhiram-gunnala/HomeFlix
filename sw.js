// Service worker: a small helper the browser runs in the background.
// It saves the app's own files (HTML, CSS, JS, icons) so the app still opens with a bad
// connection, and makes the app installable. It never saves your videos or OneDrive data.

// Change this number whenever you change any app file, so phones pick up the new version.
const VERSION = "v38"; // also update ?v= in index.html
const CACHE = `app-${VERSION}`;
// Pictures (posters, covers) are kept here across app versions, so they show instantly.
const THUMBS = "thumbs-v1";
const MAX_THUMBS = 800;
// Only pictures from our own helper are cached (its address comes from js/config.js).
importScripts(`js/config.js?v=${VERSION.slice(1)}`);
const HELPER = new URL(CONFIG.workerUrl).origin;

const APP_FILES = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css?v=38",
  "js/config.js?v=38",
  "js/api.js?v=38",
  "js/state.js?v=38",
  "js/app.js?v=38",
  "js/connect.js?v=38",
  "icons/logo.svg",
  "icons/favicon-32.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

// First install: download and save the app files.
self.addEventListener("install", (event) => {
  // cache: "reload" = fetch fresh from the server, never the browser's old copy.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES.map((file) => new Request(file, { cache: "reload" })))));
  self.skipWaiting();
});

// New version: delete the old saved files.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE && key !== THUMBS).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Every request for our own files: try the internet first so you always get the newest
// version. If it takes more than 3 seconds (slow mobile data) or fails (offline), use the
// saved copy; the download keeps going in the background and updates the saved copy.
// Anything else (Microsoft, OneDrive, videos) is not touched and goes straight to the internet.
let slowUntil = 0; // for 30 s after a slow answer, use saved copies straight away

// Pictures from the helper: use the saved copy if there is one (instant, works offline),
// otherwise download it once and save it. The link's v= changes when the picture changes.
async function thumbFromCache(request, url) {
  const key = new URL(url);
  key.searchParams.delete("t"); // the pass isn't part of the picture
  const cache = await caches.open(THUMBS);
  const saved = await cache.match(key.href);
  if (saved) return saved;
  const response = await fetch(url.href, { mode: "cors", credentials: "omit" });
  if (response.ok && response.type !== "opaque") {
    await cache.put(key.href, response.clone());
    trimThumbs(cache);
  }
  return response;
}

let trimming = false;
async function trimThumbs(cache) {
  if (trimming) return;
  trimming = true;
  const keys = await cache.keys();
  // Oldest first: delete the extra ones.
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_THUMBS)).map((key) => cache.delete(key)));
  trimming = false;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.origin === HELPER && url.pathname === "/api/thumb" && url.searchParams.has("v")) {
    event.respondWith(thumbFromCache(event.request, url).catch(() => fetch(event.request)));
    return;
  }
  if (url.origin !== self.location.origin) return;

  let saving = Promise.resolve();
  // "no-cache": always ask the server whether the file changed (don't reuse the browser's
  // own copy), so a new version never mixes old and new files.
  const network = fetch(url.href, { cache: "no-cache", credentials: "same-origin" }).then((response) => {
    if (response.ok && (!url.search || /^\?v=\w+$/.test(url.search))) {
      const copy = response.clone();
      saving = caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  });
  event.waitUntil(network.then(() => saving).catch(() => {}));

  event.respondWith(
    (async () => {
      // A versioned file (?v=38) must match exactly, so old and new files never mix.
      const versioned = /^\?v=\w+$/.test(url.search);
      const saved = await caches.match(event.request, { ignoreSearch: !versioned });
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
