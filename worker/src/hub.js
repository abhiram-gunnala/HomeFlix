// "Connect" hub: one live room for the household's open apps (like Spotify Connect).
// Each open app keeps a WebSocket here. The hub knows which devices are open and what
// they play, and passes remote-control commands from one device to another.
// It holds no passes, tokens or progress: progress stays in /api/state.
// Uses the WebSocket Hibernation API, so idle connections cost nothing on the free plan.

const MAX_DEVICES = 12;
const MAX_MESSAGE = 2048;
const MAX_PER_SECOND = 10;
const GONE_AFTER = 60_000; // iPhone drops sockets in the background without saying so
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ITEM_ID = /^[A-Za-z0-9!._-]{1,200}$/;
const ACTIONS = new Set(["play", "pause", "seek", "stop", "open"]);

const clean = (text, max) => (typeof text === "string" ? text.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max) : "");
const number = (value) => (Number.isFinite(value) && value >= 0 && value <= 1e6 ? Math.round(value * 10) / 10 : null);

export class Hub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.upgrades = new Map(); // address -> recent connection times (memory only)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    // The Worker already checked the pass and the site address before sending the request here.
    const ip = request.headers.get("X-Client-IP") || "?";
    const now = Date.now();
    const recent = (this.upgrades.get(ip) || []).filter((t) => now - t < 60_000);
    if (recent.length >= 5) return new Response("Too many connections, wait a minute", { status: 429 });
    recent.push(now);
    this.upgrades.set(ip, recent);

    // Room for a new device: drop sockets that went quiet, then the longest-idle one.
    let sockets = this.ctx.getWebSockets();
    for (const ws of sockets) if (now - (ws.deserializeAttachment()?.seen || 0) > GONE_AFTER) ws.close(1001, "gone");
    sockets = this.ctx.getWebSockets().filter((ws) => ws.readyState === 1);
    if (sockets.length >= MAX_DEVICES) {
      sockets.sort((a, b) => a.deserializeAttachment().seen - b.deserializeAttachment().seen)[0].close(1001, "too many devices");
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: null, name: "", profile: "", exp: Number(request.headers.get("X-Pass-Exp")) || 0, seen: now, win: now, n: 0, state: null });
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "homeflix" } });
  }

  webSocketMessage(ws, message) {
    const me = ws.deserializeAttachment();
    const now = Date.now();
    if (typeof message !== "string" || message.length > MAX_MESSAGE) return ws.close(1008, "too big");
    if (now / 1000 > me.exp) return ws.close(1008, "PIN needed");
    if (now - me.win > 1000) {
      me.win = now;
      me.n = 0;
    }
    if (++me.n > MAX_PER_SECOND) return ws.close(1008, "slow down");
    let m;
    try {
      m = JSON.parse(message);
    } catch {
      return ws.close(1008, "bad message");
    }
    me.seen = now;

    if (m?.type === "hello") {
      // The hub decides who you are: a claimed id that another open socket uses gets a new one.
      const taken = this.others(ws).some((other) => other.deserializeAttachment().id === m.id);
      me.id = UUID.test(m.id || "") && !taken ? m.id : crypto.randomUUID();
      me.name = clean(m.name, 24) || "Device";
      me.profile = /^p[1-6]$/.test(m.profile || "") ? m.profile : "";
      ws.serializeAttachment(me);
      ws.send(JSON.stringify({ type: "welcome", id: me.id }));
      return this.broadcast();
    }
    if (!me.id) return ws.close(1008, "say hello first");

    if (m?.type === "state") {
      const playing = m.videoId && ITEM_ID.test(m.videoId) && ITEM_ID.test(m.drive || "");
      me.state = playing
        ? { videoId: m.videoId, drive: m.drive, title: clean(m.title, 80), position: number(m.position) ?? 0, duration: number(m.duration), paused: Boolean(m.paused), at: now }
        : null;
      if (m.name) me.name = clean(m.name, 24) || me.name;
      ws.serializeAttachment(me);
      return this.broadcast();
    }

    if (m?.type === "command") {
      ws.serializeAttachment(me);
      if (!ACTIONS.has(m.action)) return;
      const target = this.others(ws).find((other) => other.deserializeAttachment().id === m.to);
      if (!target) return;
      // Rebuilt from allowed fields only; "from" is set here, never taken from the sender.
      const out = { type: "command", from: me.id, fromName: me.name, action: m.action };
      if (m.action === "seek" || m.action === "open") out.position = number(m.position) ?? 0;
      if (m.action === "open") {
        if (!ITEM_ID.test(m.videoId || "") || !ITEM_ID.test(m.drive || "")) return;
        out.videoId = m.videoId;
        out.drive = m.drive;
      }
      target.send(JSON.stringify(out));
      return;
    }
    ws.serializeAttachment(me);
  }

  webSocketClose(ws) {
    this.broadcast(ws);
  }

  webSocketError(ws) {
    this.broadcast(ws);
  }

  others(ws) {
    return this.ctx.getWebSockets().filter((other) => other !== ws && other.readyState === 1);
  }

  // Tell every open app who is here and what they're playing.
  broadcast(leaving = null) {
    const now = Date.now();
    // A pass that ran out means no more updates for that socket.
    for (const ws of this.ctx.getWebSockets()) if (ws !== leaving && ws.readyState === 1 && now / 1000 > ws.deserializeAttachment().exp) ws.close(1008, "PIN needed");
    const open = this.ctx.getWebSockets().filter((ws) => ws !== leaving && ws.readyState === 1);
    const devices = open
      .map((ws) => ws.deserializeAttachment())
      .filter((d) => d.id && now - d.seen <= GONE_AFTER)
      .map(({ id, name, profile, state }) => ({ id, name, profile, state }));
    const text = JSON.stringify({ type: "devices", devices });
    for (const ws of open) {
      try {
        ws.send(text);
      } catch { /* closed meanwhile */ }
    }
  }
}
