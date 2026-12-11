// All the settings for the app live here, so you only change one file.
// Nothing in this file is secret.

const CONFIG = {
  // Placeholder until you pick a name. Also change it in manifest.webmanifest and
  // in index.html (apple-mobile-web-app-title): those are the name under the home-screen icon.
  appName: "My Media",

  // Address of your Cloudflare Worker (the helper that reads OneDrive).
  // "npx wrangler deploy" prints it, e.g. https://my-media-helper.yourname.workers.dev
  workerUrl: "PASTE_YOUR_WORKER_URL_HERE",
};
