// Talks to your Cloudflare Worker, which reads OneDrive for the app.
// Nobody signs in to Microsoft here: the app only needs the PIN once per device.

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
    const response = await fetch(`${this.base()}/api/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Couldn't reach the helper");
    localStorage.setItem("pass", data.pass);
  },

  forget() {
    localStorage.removeItem("pass");
  },

  // Get the rows: { folder, rows: [{ name, videos: [{ id, driveId, title, thumbnail }] }] }.
  // rows is null when the Media folder doesn't exist.
  async library() {
    const response = await fetch(`${this.base()}/api/library`, {
      headers: { Authorization: `Bearer ${this.pass}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Helper error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data;
  },

  // The player uses this link. The helper checks the pass and sends the player on
  // to OneDrive's temporary video link.
  streamUrl(video) {
    const params = new URLSearchParams({ id: video.id, drive: video.driveId, t: this.pass });
    return `${this.base()}/api/stream?${params}`;
  },

  // OneDrive's direct link to the file (valid about an hour), for other apps like VLC.
  async directUrl(video) {
    const response = await fetch(`${this.streamUrl(video)}&format=json`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
      const error = new Error(data.error || `Helper error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data.url;
  },
};
