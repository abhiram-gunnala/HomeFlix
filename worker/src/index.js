// The helper that reads your OneDrive for the app, so nobody has to sign in to Microsoft.
// It runs for free on Cloudflare Workers.
//
// How it works:
// 1. Once, you open /setup and sign in to Microsoft. The helper keeps a "refresh token"
//    (a long-lived key for read-only access to your files) in Cloudflare's storage.
// 2. The app asks for the PIN. If it's right, the helper gives the app a pass that lasts 180 days.
// 3. With that pass, the app can ask for the video list and for a link to play a video.
//
// Secrets (added with "npx wrangler secret put NAME", never written in code):
//   MS_CLIENT_SECRET  the client secret from Entra
//   APP_PIN           the PIN you and your wife type
//   SESSION_SECRET    a long random text used to sign the 180-day passes
//   SETUP_KEY         a long random text that protects the /setup page

const GRAPH = "https://graph.microsoft.com/v1.0";
const LOGIN = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPES = "offline_access User.Read Files.Read.All";
const PASS_DAYS = 180;
const MAX_WRONG_PINS = 8; // per device address, per 15 minutes

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let cors = {};

    try {
      cors = corsHeaders(request, env);
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

      switch (url.pathname) {
        case "/":
          return await status(env);
        case "/setup":
          return await setup(url, env);
        case "/callback":
          return await callback(url, env);
        case "/api/unlock":
          return await unlock(request, env, cors);
        case "/api/library":
          await requirePass(request.headers.get("Authorization")?.replace("Bearer ", ""), env);
          return json(await loadLibrary(env), cors);
        case "/api/stream":
          await requirePass(url.searchParams.get("t"), env);
          return await stream(url, env, cors);
        default:
          return new Response("Not found", { status: 404, headers: cors });
      }
    } catch (error) {
      const code = error.status || 500;
      if (code === 500) console.error(error);
      // Pages you open yourself (setup) get a readable page; the app gets JSON.
      if (!url.pathname.startsWith("/api/")) return page(`Problem: ${error.message}`, code);
      return json({ error: error.message }, cors, code);
    }
  },
};

// ---------- Status page ----------

// Open the helper's address in a browser to see if everything is set up.
// It only says yes/no for each setting, never the values.
async function status(env) {
  const checks = [
    ["Code is running", true],
    ["Storage TOKENS (KV binding)", Boolean(env.TOKENS?.get)],
    ["Variable ALLOWED_ORIGINS", Boolean(env.ALLOWED_ORIGINS)],
    ["Variable MS_CLIENT_ID", Boolean(env.MS_CLIENT_ID)],
    ["Secret MS_CLIENT_SECRET", Boolean(env.MS_CLIENT_SECRET)],
    ["Secret APP_PIN", Boolean(env.APP_PIN)],
    ["Secret SESSION_SECRET", Boolean(env.SESSION_SECRET)],
    ["Secret SETUP_KEY", Boolean(env.SETUP_KEY)],
  ];
  if (env.TOKENS?.get) {
    checks.push(["OneDrive connected (setup link done)", Boolean(await env.TOKENS.get("refresh_token"))]);
    // Live test: really talk to Microsoft and look for the Media folder.
    const folder = env.MEDIA_FOLDER || "Media";
    try {
      const media = await graphGet(`/me/drive/root:/${encodeURIComponent(folder)}?$select=id`, env);
      checks.push([`Can read the "${folder}" folder`, Boolean(media), media ? "" : "folder not found"]);
      if (media) checks.push(...(await probeFirstVideo(env)));
    } catch (error) {
      checks.push([`Can read the "${folder}" folder`, false, error.message]);
    }
  }
  const lines = checks.map(([name, ok, why]) => `${ok ? "✅" : "❌"} ${name}${!ok && why ? ` (${why})` : ""}`).join("\n");
  return page(`Helper status\n\n${lines}`);
}

// Ask OneDrive for the first 2 bytes of one video, like Safari does before playing.
// A good answer is "206 Partial Content" with a video content type.
async function probeFirstVideo(env) {
  try {
    // Same list the app sees, so videos in subfolders (Movies, ...) count too.
    const library = await loadLibrary(env);
    const video = library.rows?.find((row) => row.videos.length)?.videos[0];
    if (!video) return [];
    const link = await downloadLink(`/drives/${encodeURIComponent(video.driveId)}/items/${encodeURIComponent(video.id)}`, env);
    const response = await fetch(link, { headers: { Range: "bytes=0-1" } });
    await response.body?.cancel();
    const h = (name) => response.headers.get(name) || "none";
    const ok = response.status === 206;
    return [[
      `Video test "${video.title}": answer ${response.status}, type ${h("Content-Type")}, ranges ${h("Accept-Ranges")}, range ${h("Content-Range")}, host ${new URL(response.url || link).host}`,
      ok,
    ]];
  } catch (error) {
    return [["Video test", false, error.message]];
  }
}

// ---------- Small helpers ----------

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function json(data, headers = {}, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Only your own site may use this helper from a browser.
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
}

const encoder = new TextEncoder();

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

// Compare two texts without leaking how many characters matched (timing-safe).
async function sameText(a, b) {
  return crypto.subtle.timingSafeEqual(await sha256(a), await sha256(b));
}

async function sign(text, env) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

// ---------- PIN and passes ----------

// A pass looks like "1767225600.signature": an expiry time plus a signature only this
// helper can make. Changing SESSION_SECRET cancels every pass (e.g. after changing the PIN).
async function makePass(env) {
  const expires = Math.floor(Date.now() / 1000) + PASS_DAYS * 24 * 3600;
  return `${expires}.${await sign(String(expires), env)}`;
}

async function requirePass(pass, env) {
  const [expires, signature] = (pass || "").split(".");
  if (!expires || !signature) throw httpError(401, "PIN needed");
  if (Number(expires) < Date.now() / 1000) throw httpError(401, "PIN needed");
  if (!(await sameText(signature, await sign(expires, env)))) throw httpError(401, "PIN needed");
}

async function unlock(request, env, cors) {
  if (request.method !== "POST") throw httpError(405, "Use POST");

  // Slow down guessing: too many wrong PINs from one address = wait 15 minutes.
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const failKey = `fail:${ip}`;
  const fails = Number(await env.TOKENS.get(failKey)) || 0;
  if (fails >= MAX_WRONG_PINS) throw httpError(429, "Too many wrong PINs. Try again in 15 minutes.");

  const { pin } = await request.json().catch(() => ({}));
  if (typeof pin !== "string" || !(await sameText(pin, env.APP_PIN))) {
    await env.TOKENS.put(failKey, String(fails + 1), { expirationTtl: 900 });
    throw httpError(403, "Wrong PIN");
  }
  await env.TOKENS.delete(failKey); // right PIN: forget earlier mistakes from this address
  return json({ pass: await makePass(env), days: PASS_DAYS }, cors);
}

// ---------- One-time Microsoft connection (/setup and /callback) ----------

function callbackUrl(url) {
  return `${url.origin}/callback`;
}

async function setup(url, env) {
  if (!env.SETUP_KEY || !(await sameText(url.searchParams.get("key") || "", env.SETUP_KEY))) {
    return page("Wrong or missing setup key. Check SETUP_KEY in Cloudflare and the key at the end of the link.", 403);
  }
  // "state" is a random value we check when Microsoft sends you back, to block forged requests.
  const state = crypto.randomUUID();
  await env.TOKENS.put(`state:${state}`, "1", { expirationTtl: 600 });
  const params = new URLSearchParams({
    client_id: env.MS_CLIENT_ID,
    response_type: "code",
    redirect_uri: callbackUrl(url),
    scope: SCOPES,
    state,
    prompt: "select_account",
  });
  return Response.redirect(`${LOGIN}/authorize?${params}`, 302);
}

async function callback(url, env) {
  const state = url.searchParams.get("state");
  if (!state || !(await env.TOKENS.get(`state:${state}`))) {
    return page("Setup link expired. Open the /setup link again.", 400);
  }
  await env.TOKENS.delete(`state:${state}`);

  if (url.searchParams.get("error")) {
    return page(`Microsoft said: ${url.searchParams.get("error_description") || url.searchParams.get("error")}`, 400);
  }

  await requestTokens(env, {
    grant_type: "authorization_code",
    code: url.searchParams.get("code"),
    redirect_uri: callbackUrl(url),
  });
  return page("✅ Connected to your OneDrive. You can close this page and open the app.");
}

function page(message, status = 200) {
  const safe = message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:18px system-ui;padding:2em;background:#0f0f14;color:#fff;white-space:pre-wrap">${safe}</body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

// ---------- Microsoft tokens ----------

// Ask Microsoft for tokens and save them. Microsoft sends a new refresh token each time,
// so we always keep the newest one.
async function requestTokens(env, body) {
  const response = await fetch(`${LOGIN}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.MS_CLIENT_ID,
      client_secret: env.MS_CLIENT_SECRET,
      scope: SCOPES,
      ...body,
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    console.error("Token error", data);
    throw httpError(502, `Microsoft login problem: ${data.error_description || data.error}`);
  }
  await env.TOKENS.put("refresh_token", data.refresh_token);
  const access = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  await env.TOKENS.put("access_token", JSON.stringify(access), { expirationTtl: data.expires_in });
  return access.token;
}

// An access token lasts about an hour. Reuse it while it's valid, otherwise refresh it.
async function getAccessToken(env) {
  const saved = JSON.parse((await env.TOKENS.get("access_token")) || "null");
  if (saved && saved.expires - Date.now() > 120_000) return saved.token;

  const refreshToken = await env.TOKENS.get("refresh_token");
  if (!refreshToken) throw httpError(503, "Helper not connected to OneDrive yet. Open the /setup link.");
  return requestTokens(env, { grant_type: "refresh_token", refresh_token: refreshToken });
}

async function graphGet(path, env) {
  const response = await fetch(path.startsWith("http") ? path : GRAPH + path, {
    headers: { Authorization: `Bearer ${await getAccessToken(env)}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw httpError(502, `OneDrive error ${response.status}`);
  return response.json();
}

// ---------- Reading the Media folder ----------

async function listChildren(driveId, itemId, env) {
  const items = [];
  let next = `/drives/${driveId}/items/${itemId}/children?$top=200&$expand=thumbnails`;
  while (next) {
    const page = await graphGet(next, env);
    if (!page) break; // folder vanished while reading
    items.push(...page.value);
    next = page["@odata.nextLink"];
  }
  return items;
}

function isVideo(item) {
  return item.file?.mimeType?.startsWith("video/") || Boolean(item.video);
}

function toVideo(file, driveId) {
  return {
    id: file.id,
    driveId,
    title: file.name.replace(/\.[^.]+$/, ""),
    ext: (file.name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase(),
    thumbnail: file.thumbnails?.[0]?.large?.url ?? null,
  };
}

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });

// Rows: videos directly in Media first, then one row per subfolder (A–Z).
async function loadLibrary(env) {
  const folderName = env.MEDIA_FOLDER || "Media";
  const media = await graphGet(`/me/drive/root:/${encodeURIComponent(folderName)}`, env);
  if (!media) return { folder: folderName, rows: null };

  const driveId = media.parentReference.driveId;
  const children = await listChildren(driveId, media.id, env);

  const loose = children.filter(isVideo).map((f) => toVideo(f, driveId)).sort(byTitle);
  const folders = children.filter((item) => item.folder);

  const folderRows = await Promise.all(
    folders.map(async (folder) => {
      const files = await listChildren(driveId, folder.id, env);
      const videos = files.filter(isVideo).map((f) => toVideo(f, driveId)).sort(byTitle);
      return { name: folder.name, videos };
    })
  );

  const rows = folderRows.filter((row) => row.videos.length).sort((a, b) => a.name.localeCompare(b.name));
  if (loose.length) rows.unshift({ name: folderName, videos: loose });
  return { folder: folderName, rows };
}

// ---------- Playing a video ----------

// OneDrive's temporary download link for a file. Usually it's in the item itself;
// if Microsoft leaves it out, ask the /content address, which redirects to it.
async function downloadLink(itemPath, env) {
  const item = await graphGet(itemPath, env);
  if (!item) throw httpError(404, "Video not found");
  if (item["@microsoft.graph.downloadUrl"]) return item["@microsoft.graph.downloadUrl"];
  const response = await fetch(`${GRAPH}${itemPath}/content`, {
    headers: { Authorization: `Bearer ${await getAccessToken(env)}` },
    redirect: "manual",
  });
  const location = response.headers.get("Location");
  if (!location) throw httpError(502, `OneDrive gave no download link (${response.status})`);
  return location;
}

// Send the video player straight to OneDrive's temporary download link (valid ~1 hour).
// The video itself never goes through this helper, so it stays fast and free.
async function stream(url, env, cors) {
  const id = url.searchParams.get("id");
  const drive = url.searchParams.get("drive");
  if (!/^[\w!.~=-]{1,400}$/.test(id || "") || !/^[\w!.~=-]{1,400}$/.test(drive || "")) throw httpError(400, "Bad video id");
  const link = await downloadLink(`/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(id)}`, env);
  // ?format=json gives the app the direct link (used for "Open in VLC").
  if (url.searchParams.get("format") === "json") return json({ url: link }, cors);
  return new Response(null, { status: 302, headers: { Location: link, "Cache-Control": "no-store" } });
}
