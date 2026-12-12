// "Who's watching?" profiles, and where each person stopped in each video.
// This device keeps its own copy (so it works offline); the helper keeps the shared copy,
// so your place follows you from iPhone to iPad. Newest change wins.

const Progress = {
  profiles: [],
  syncing: null,
  lastPush: 0,
  lastPull: 0,

  get profile() {
    return localStorage.getItem("profile");
  },
  profileName() {
    return this.profiles.find((p) => p.id === this.profile)?.name || "";
  },

  // The same video on any device: drive + item id (survives renames and moves).
  keyOf(video) {
    return `${String(video.driveId || "").toLowerCase()}!${video.id}`;
  },

  read(name) {
    try {
      return JSON.parse(localStorage.getItem(`${name}:${this.profile}`) || "null");
    } catch {
      return null;
    }
  },
  write(name, value) {
    localStorage.setItem(`${name}:${this.profile}`, JSON.stringify(value));
  },
  state() {
    return this.read("state") || { v: 1, items: {}, list: {} };
  },

  // { s, d, at, done, hidden } or null.
  get(video) {
    if (!this.profile || !video?.id) return null;
    return this.state().items[this.keyOf(video)] || null;
  },

  // Save a change here at once, and remember to send it to the helper.
  set(video, entry) {
    if (!this.profile || !video?.id) return;
    const key = this.keyOf(video);
    const full = { s: 0, d: 0, ...entry, at: Date.now() };
    const state = this.state();
    state.items[key] = full;
    this.write("state", state);
    const pending = this.read("pending") || {};
    pending[key] = full;
    this.write("pending", pending);
  },

  // Newest change wins, key by key.
  merge(local, remote) {
    for (const [key, entry] of Object.entries(remote || {})) {
      if (!local[key] || entry.at > local[key].at) local[key] = entry;
    }
  },

  // Send changes to the helper. While playing this runs at most every 2 minutes
  // (each send is one storage write, and the free plan allows 1,000 a day).
  async push({ beacon = false, force = false } = {}) {
    if (!this.profile || !Api.pass || !Api.isConfigured()) return;
    const pending = this.read("pending");
    if (!pending || !Object.keys(pending).length) return;
    if (!force && !beacon && Date.now() - this.lastPush < 120000) return;
    this.lastPush = Date.now();
    const profile = this.profile;
    const body = { p: profile, changes: { items: pending } };
    if (beacon && navigator.sendBeacon) {
      // The page is closing: the browser sends this even after the app is gone.
      // Plain text needs no permission check first; the pass goes in the body.
      const sent = navigator.sendBeacon(`${Api.base()}/api/state`, new Blob([JSON.stringify({ ...body, t: Api.pass })], { type: "text/plain" }));
      if (sent) return; // kept as pending until a later answer confirms it
    }
    try {
      const remote = await Api.saveState(body);
      if (profile !== this.profile) return;
      this.absorb(remote);
    } catch (error) {
      this.lastPush = 0; // try again at the next chance
      if (error.status === 401) pinLost();
    }
  },

  // Get the other devices' changes.
  async pull({ force = false } = {}) {
    if (!this.profile || !Api.pass || !Api.isConfigured()) return false;
    if (!force && Date.now() - this.lastPull < 30000) return false;
    this.lastPull = Date.now();
    const profile = this.profile;
    try {
      const remote = await Api.loadState(profile);
      if (profile !== this.profile) return false;
      const before = JSON.stringify(this.state());
      this.absorb(remote);
      if (Object.keys(this.read("pending") || {}).length) this.push({ force: true });
      return JSON.stringify(this.state()) !== before;
    } catch (error) {
      if (error.status === 401) pinLost();
      return false;
    }
  },

  // Take in the helper's copy; forget pending changes it now has.
  absorb(remote) {
    if (!remote?.items) return;
    const state = this.state();
    this.merge(state.items, remote.items);
    this.merge(state.list, remote.list);
    this.write("state", state);
    const pending = this.read("pending") || {};
    for (const key of Object.keys(pending)) {
      const have = remote.items[key];
      const same = have && ["s", "d"].every((f) => have[f] === Math.round(pending[key][f])) && !!have.done === !!pending[key].done && !!have.hidden === !!pending[key].hidden;
      if (have && (have.at >= pending[key].at || same)) delete pending[key];
    }
    this.write("pending", pending);
  },

  // Older versions saved one shared place per device as pos:<id>. The first profile
  // picked on this device takes them over.
  migrate(rows) {
    if (localStorage.getItem("migrated")) return;
    const byId = new Map();
    for (const row of rows || []) for (const video of row.videos || []) byId.set(video.id, video);
    const state = this.state();
    const pending = this.read("pending") || {};
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("pos:")) continue;
      const video = byId.get(key.slice(4));
      try {
        const old = JSON.parse(localStorage.getItem(key));
        if (video && old && old.duration > 0) {
          const entry = { s: Math.round(old.seconds), d: Math.round(old.duration), at: old.at || Date.now() };
          if (old.seconds / old.duration >= 0.95) entry.done = true;
          const k = this.keyOf(video);
          if (!state.items[k] || entry.at > state.items[k].at) {
            state.items[k] = entry;
            pending[k] = entry;
          }
        }
      } catch {}
      if (video) localStorage.removeItem(key);
    }
    this.write("state", state);
    this.write("pending", pending);
    localStorage.setItem("migrated", "1");
  },

  async loadProfiles() {
    try {
      this.profiles = (await Api.profiles()).profiles;
      localStorage.setItem("profiles", JSON.stringify(this.profiles));
    } catch (error) {
      this.profiles = JSON.parse(localStorage.getItem("profiles") || "null") || [];
      if (error.status === 401) throw error;
    }
    return this.profiles;
  },
};

// Send changes when the app goes to the background or closes, and when back online.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") Progress.push({ beacon: true });
});
window.addEventListener("pagehide", () => Progress.push({ beacon: true }));
window.addEventListener("online", () => Progress.push({ force: true }));
