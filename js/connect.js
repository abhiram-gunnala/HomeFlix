// "Connect": every open copy of the app on your iPhone, iPad, PC or TV browser shows up
// in Devices. From one device you can pause, skip or stop another, or move a video to it.
// Devices unlocked with your PIN join by themselves. The app works normally without it.

const Connect = {
  ws: null,
  devices: [],
  me: null,
  retry: 0,
  timer: null,
  lastSent: 0,

  get deviceId() {
    let id = localStorage.getItem("deviceId");
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16));
      localStorage.setItem("deviceId", id);
    }
    return id;
  },
  get name() {
    const saved = localStorage.getItem("deviceName");
    if (saved) return saved;
    const ua = navigator.userAgent;
    if (/iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return "iPad";
    if (/iPhone/.test(ua)) return "iPhone";
    if (/Android/.test(ua)) return "Android";
    if (/Windows/.test(ua)) return "PC";
    if (/Mac/.test(ua)) return "Mac";
    return "Device";
  },

  start() {
    if (!Api.isConfigured() || !Api.pass || !("WebSocket" in window)) return;
    if (this.ws && this.ws.readyState <= 1) return;
    let ws;
    try {
      // The pass goes as a WebSocket "subprotocol", so it never shows up in an address.
      ws = new WebSocket(`${Api.base().replace(/^http/, "ws")}/api/connect`, ["homeflix", `pass.${Api.pass}`]);
    } catch {
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.hello();
    };
    ws.onmessage = (event) => {
      let m;
      try {
        m = JSON.parse(event.data);
      } catch {
        return;
      }
      if (m.type === "welcome") {
        this.me = m.id;
        if (m.id !== this.deviceId) localStorage.setItem("deviceId", m.id);
      } else if (m.type === "devices") {
        this.devices = Array.isArray(m.devices) ? m.devices : [];
        drawDevices();
        if (!$("player").hidden && Player.current) drawCastSheetIfOpen();
      } else if (m.type === "command") {
        this.obey(m);
      }
    };
    ws.onclose = () => {
      this.ws = null;
      this.devices = [];
      drawDevices();
      // Try again later (only while the app is on screen; iPhone closes it in the background).
      clearTimeout(this.timer);
      if (document.visibilityState === "visible") {
        const wait = [2, 5, 15, 30, 60][Math.min(this.retry++, 4)] * 1000;
        this.timer = setTimeout(() => this.start(), wait);
      }
    };
  },

  hello() {
    this.send({ type: "hello", id: this.me || this.deviceId, name: this.name, profile: Progress.profile || "" });
    this.sendState(true);
  },

  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  },

  // What this device is doing. Sent on changes, every 5 s while playing, and every 25 s
  // as a heartbeat (so the others know this device is still here).
  sendState(force = false) {
    const element = $("player-video");
    const video = Player.current;
    const playing = video && !$("player").hidden && !element.paused;
    if (!force && Date.now() - this.lastSent < (playing ? 5000 : 25000)) return;
    this.lastSent = Date.now();
    this.send(
      video && !$("player").hidden
        ? { type: "state", videoId: video.id, drive: video.driveId, title: video.title, position: element.currentTime || 0, duration: element.duration || 0, paused: element.paused }
        : { type: "state" }
    );
  },

  command(to, action, extra = {}) {
    this.send({ type: "command", to, action, ...extra });
  },

  // Another device asked this one to do something.
  obey(m) {
    const element = $("player-video");
    if (m.action === "open") {
      const video = currentRows.flatMap((row) => row.videos).find((v) => v.id === m.videoId && v.driveId === m.drive);
      if (!video) return showToast("That video isn't in this device's list yet. Pull down to refresh.");
      Player.forceAt = m.position || 0;
      Player.open(video);
      showToast(`Playing here, sent from ${m.fromName || "another device"}.`);
      return;
    }
    if (!Player.current || $("player").hidden) return;
    if (m.action === "play") element.play().catch(() => ($("tap-play").hidden = false));
    if (m.action === "pause") element.pause();
    if (m.action === "seek") element.currentTime = Math.min(m.position || 0, element.duration || Infinity);
    if (m.action === "stop") Player.close();
    this.sendState(true);
  },
};

// Keep the hub up to date, and reconnect when the app comes back on screen.
{
  const element = $("player-video");
  for (const name of ["play", "pause", "seeked", "emptied"]) element.addEventListener(name, () => Connect.sendState(true));
  element.addEventListener("timeupdate", () => Connect.sendState());
  setInterval(() => Connect.sendState(), 25000);
  const wake = () => {
    if (document.visibilityState !== "visible") return;
    clearTimeout(Connect.timer);
    Connect.retry = 0;
    Connect.start();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", wake);
  window.addEventListener("online", wake);
}

// ---------- The Devices sheet ----------

function deviceStatus(device) {
  const s = device.state;
  if (!s) return "Not playing";
  const at = s.paused ? s.position : s.position + (Date.now() - (s.at || Date.now())) / 1000;
  return `${s.paused ? "Paused" : "Playing"}: ${s.title} · ${formatDuration(Math.max(0, at))}`;
}

function drawDevices() {
  const sheet = $("devices");
  if (!sheet || sheet.hidden) return;
  const list = $("devices-list");
  const others = Connect.devices.filter((d) => d.id !== Connect.me);
  const items = [
    {
      icon: "devices",
      label: `${Connect.name} (this device)`,
      hint: "Tap to rename",
      onClick: renameDevice,
    },
  ];
  for (const device of others) {
    items.push({
      icon: "devices",
      label: device.name,
      hint: deviceStatus(device),
      onClick: () => openRemote(device.id),
    });
  }
  sheetItems(list, items);
  $("devices-empty").hidden = others.length > 0;
  $("devices-offline").hidden = Boolean(Connect.ws && Connect.ws.readyState === 1);
  $("devices-offline").textContent = Connect.retry > 0 ? "Can't reach your other devices right now." : "Connecting…";
}

function renameDevice() {
  const box = $("devices-rename");
  box.hidden = false;
  const input = $("devices-name");
  input.value = Connect.name;
  input.focus();
}
$("devices-rename").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("devices-name").value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24);
  if (name) localStorage.setItem("deviceName", name);
  $("devices-rename").hidden = true;
  Connect.hello(); // the hub keeps this device's id and takes the new name
  drawDevices();
});

// Remote control for one device.
function openRemote(id) {
  const device = Connect.devices.find((d) => d.id === id);
  if (!device) return;
  const panel = $("remote");
  panel.hidden = false;
  panel.dataset.id = id;
  drawRemote();
}
function drawRemote() {
  const panel = $("remote");
  if (panel.hidden) return;
  const device = Connect.devices.find((d) => d.id === panel.dataset.id);
  if (!device) {
    panel.hidden = true;
    return;
  }
  $("remote-name").textContent = device.name;
  $("remote-status").textContent = deviceStatus(device);
  const has = Boolean(device.state);
  for (const id of ["remote-back", "remote-toggle", "remote-forward", "remote-stop", "remote-here"]) $(id).disabled = !has;
  $("remote-toggle").innerHTML = icon(device.state && !device.state.paused ? "pause" : "play");
}
function remotePosition(device) {
  const s = device.state;
  return s.paused ? s.position : s.position + (Date.now() - s.at) / 1000;
}
function remoteAction(kind) {
  const device = Connect.devices.find((d) => d.id === $("remote").dataset.id);
  if (!device?.state) return;
  if (kind === "toggle") Connect.command(device.id, device.state.paused ? "play" : "pause");
  if (kind === "back") Connect.command(device.id, "seek", { position: Math.max(0, remotePosition(device) - 10) });
  if (kind === "forward") Connect.command(device.id, "seek", { position: remotePosition(device) + 10 });
  if (kind === "stop") Connect.command(device.id, "stop");
  if (kind === "here") {
    // Move playback here: stop it there, start it on this device at the same spot.
    const video = currentRows.flatMap((row) => row.videos).find((v) => v.id === device.state.videoId);
    if (!video) return showToast("That video isn't in this device's list yet. Pull down to refresh.");
    Connect.command(device.id, "pause");
    closeDevices();
    Player.forceAt = remotePosition(device);
    Player.open(video);
  }
}
for (const kind of ["back", "toggle", "forward", "stop", "here"]) $(`remote-${kind}`).addEventListener("click", () => remoteAction(kind));
$("remote-close").addEventListener("click", () => ($("remote").hidden = true));

function openDevices() {
  $("devices").hidden = false;
  $("devices-rename").hidden = true;
  $("remote").hidden = true;
  Connect.start();
  drawDevices();
}
function closeDevices() {
  $("devices").hidden = true;
}
$("nav-devices").addEventListener("click", openDevices);
$("devices-close").addEventListener("click", closeDevices);
$("devices").addEventListener("click", (event) => {
  if (event.target === $("devices")) closeDevices();
});
setInterval(() => {
  if (!$("devices").hidden) {
    drawDevices();
    drawRemote();
  }
}, 1000);
Connect.start();
