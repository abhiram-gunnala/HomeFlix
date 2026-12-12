// Talks to your Cloudflare Worker, which reads OneDrive for the app.
// Nobody signs in to Microsoft here: the app only needs the PIN once per device.

// fetch with a time limit. A slow or stuck connection gives the same error as no
// connection (a TypeError), so the app shows "Couldn't reach the helper".
async function fetchWithTimeout(url, options = {}, ms = 10000) {
  const signal = AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  try {
    return await fetch(url, { ...options, signal });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      const timeout = new TypeError("Couldn't reach the helper (it took too long)");
      timeout.timeout = true;
      throw timeout;
    }
    throw error;
  }
}

const Api = {
  // The 180-day pass the helper gives after a correct PIN, saved on this device.
  get pass() {
    return localStorage.getItem("pass");
  },

  isConfigured() {
    return !CONFIG.workerUrl.startsWith("PASTE_");
  },

  base() {
    return CONFIG.workerUrl.replace(/\/+$/, "");
  },

  // Send the PIN. Throws an error with a friendly message if it's wrong.
  async unlock(pin) {
    const response = await fetchWithTimeout(`${this.base()}/api/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    }, 10000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Couldn't reach the helper");
    localStorage.setItem("pass", data.pass);
  },

  forget() {
    localStorage.removeItem("pass");
    // Saved pictures go too, so a shared or lost phone keeps nothing from the library.
    if (window.caches) caches.delete("thumbs-v1").catch(() => {});
  },

  // Get the rows: { folder, rows: [{ name, videos: [{ id, driveId, title, thumbnail }] }] }.
  // rows is null when the Media folder doesn't exist.
  async library() {
    const response = await fetchWithTimeout(`${this.base()}/api/library`, {
      headers: { Authorization: `Bearer ${this.pass}` },
    }, 15000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Helper error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data;
  },

  // A JSON call to the helper with the pass. Errors carry .status (401 = PIN needed).
  async call(path, { method = "GET", body, timeout = 10000 } = {}) {
    const response = await fetchWithTimeout(`${this.base()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.pass}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      keepalive: method === "POST",
    }, timeout);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Helper error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data;
  },

  // "Who's watching?" names, and each person's saved places.
  profiles() { return this.call("/api/profiles", { timeout: 5000 }); }, // short: the first open waits for it
  saveProfiles(profiles) { return this.call("/api/profiles", { method: "POST", body: { profiles } }); },
  loadState(profile) { return this.call(`/api/state?p=${encodeURIComponent(profile)}`); },
  saveState(body) { return this.call("/api/state", { method: "POST", body }); },

  // The player uses this link. The helper checks the pass and sends the player on
  // to OneDrive's temporary video link.
  streamUrl(video) {
    const params = new URLSearchParams({ id: video.id, drive: video.driveId, t: this.pass });
    return `${this.base()}/api/stream?${params}`;
  },

  // Pictures (posters, covers, video pictures) come through the helper and need the pass.
  picture(url) {
    if (!url) return null;
    const link = new URL(url);
    // Always ask our own helper address (the one the app is set up with).
    if (link.pathname.endsWith("/api/thumb")) return `${this.base()}/api/thumb${link.search}&t=${encodeURIComponent(this.pass || "")}`;
    return url;
  },

  // OneDrive's direct link to the file (valid about an hour), for other apps like VLC.
  async directUrl(video) {
    const response = await fetchWithTimeout(`${this.streamUrl(video)}&format=json`, {}, 10000);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
      const error = new Error(data.error || `Helper error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data.url;
  },
};
