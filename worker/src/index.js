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
//   SETUP_KEY         a long random text that protects /setup and the detailed status page

const GRAPH = "https://graph.microsoft.com/v1.0";
const LOGIN = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPES = "offline_access User.Read Files.Read"; // read-only, your own files
const PASS_DAYS = 180;
const MAX_WRONG_PINS = 8;      // per device address, per 15 minutes
const MAX_WRONG_PINS_ALL = 12; // across everyone, per hour (keeps KV writes far below the free daily limit)

export { Hub } from "./hub.js";

export default {
  async fetch(request, baseEnv) {
    const url = new URL(request.url);
    // A per-request view of env, so calls in this request can share one token refresh.
    const env = Object.create(baseEnv);
    env.tokenRefresh = null;
    env.origin = url.origin; // the helper's own address, for picture links
    let cors = {};

    try {
      cors = corsHeaders(request, env);
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

      switch (url.pathname) {
        case "/":
          return await status(url, env);
        case "/setup":
          return await setup(url, env);
        case "/callback":
          return await callback(url, env);
        case "/api/unlock":
          return await unlock(request, env, cors);
        case "/api/library":
          await requirePass(request.headers.get("Authorization")?.replace("Bearer ", ""), env);
          return json(await loadLibrary(env), cors);
        case "/api/thumb":
          await requirePass(url.searchParams.get("t"), env);
          return await thumb(url, env, cors);
        case "/api/profiles":
          await requirePass(request.headers.get("Authorization")?.replace("Bearer ", ""), env);
          return await profilesRoute(request, env, cors);
        case "/api/state":
          return await stateRoute(request, url, env, cors);
        case "/api/connect":
          return await connect(request, env);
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
      // Unexpected problems: details stay in the Cloudflare log, the app gets a plain message.
      return json({ error: code === 500 ? "Something went wrong in the helper" : error.message }, cors, code);
    }
  },
};

// ---------- Status page ----------

// Open the helper's address in a browser to see if everything is set up.
// It only says yes/no for each setting, never the values.
async function status(url, env) {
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
  }
  // The live OneDrive tests only run for you: add ?key=YOUR_SETUP_KEY to the address.
  const owner = env.SETUP_KEY && (await sameText(url.searchParams.get("key") || "", env.SETUP_KEY));
  if (env.TOKENS?.get && owner) {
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
  const tip = owner ? "" : "\n\nAdd ?key=YOUR_SETUP_KEY to this address to also test OneDrive.";
  return page(`Helper status\n\n${lines}${tip}`);
}

// Ask OneDrive for the first 2 bytes of one video, like Safari does before playing.
// A good answer is "206 Partial Content" with a video content type.
async function probeFirstVideo(env) {
  try {
    // Same list the app sees, so videos in subfolders (Movies, ...) count too.
    const library = await loadLibrary(env);
    const video = library.rows?.find((row) => row.videos.length)?.videos[0];
    if (!video) return [];
    const link = await downloadLink(await mediaVideo(video.driveId, video.id, env), env);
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
  // IPv6 users can have millions of addresses, so count the whole /64 block as one.
  const who = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  const failKey = `fail:${who}`;
  const fails = Number(await env.TOKENS.get(failKey)) || 0;
  if (fails >= MAX_WRONG_PINS) throw httpError(429, "Too many wrong PINs. Try again in 15 minutes.");
  // And a limit across everyone, so changing address doesn't help. Phones that are
  // already unlocked keep working.
  const allFails = Number(await env.TOKENS.get("fail:all")) || 0;
  if (allFails >= MAX_WRONG_PINS_ALL) throw httpError(429, "Too many wrong PINs. Try again in an hour.");

  const { pin } = await request.json().catch(() => ({}));
  if (typeof pin !== "string" || !(await sameText(pin, env.APP_PIN))) {
    await env.TOKENS.put(failKey, String(fails + 1), { expirationTtl: 900 });
    await env.TOKENS.put("fail:all", String(allFails + 1), { expirationTtl: 3600 });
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
  // Already connected: replacing the connection needs an extra "&reconnect=yes".
  if ((await env.TOKENS.get("refresh_token")) && url.searchParams.get("reconnect") !== "yes") {
    return page("Already connected to OneDrive.\n\nTo replace this connection (for example after changing permissions), add &reconnect=yes to the end of this address.", 409);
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
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        "Cache-Control": "no-store",
      },
    }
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
  if (!data.access_token) throw httpError(502, "Microsoft login problem: no access token in the reply");
  const access = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  memoryToken = access; // also kept in memory, so OneDrive works even if storage writes fail
  // Storage has a daily write limit. If it's used up during a normal refresh, keep going:
  // Microsoft's previous refresh token stays valid, so nothing breaks.
  // During /setup there is no previous token, so a failed save must be reported.
  const firstConnect = body.grant_type === "authorization_code";
  // Only write the refresh token when Microsoft actually sent a new one (saves KV writes).
  if (data.refresh_token && data.refresh_token !== body.refresh_token) {
    try {
      await env.TOKENS.put("refresh_token", data.refresh_token);
    } catch (error) {
      console.error("Couldn't save refresh token", error);
      if (firstConnect) throw httpError(503, "Couldn't save the connection. Try /setup again later.");
    }
  }
  try {
    await env.TOKENS.put("access_token", JSON.stringify(access), { expirationTtl: data.expires_in });
  } catch (error) {
    console.error("Couldn't save access token", error);
  }
  return access.token;
}

// An access token lasts about an hour. Reuse it while it's valid, otherwise refresh it.
let memoryToken = null; // the newest access token, kept while this copy of the helper is running

async function getAccessToken(env) {
  if (memoryToken && memoryToken.expires - Date.now() > 120_000) return memoryToken.token;
  // Many OneDrive calls run at once (one per folder). Let them share a single lookup and
  // refresh, instead of each asking Microsoft for a new token and writing the same KV keys.
  if (!env.tokenRefresh) {
    env.tokenRefresh = (async () => {
      const saved = JSON.parse((await env.TOKENS.get("access_token")) || "null");
      if (saved && saved.expires - Date.now() > 120_000) {
        memoryToken = saved;
        return saved.token;
      }
      const refreshToken = await env.TOKENS.get("refresh_token");
      if (!refreshToken) throw httpError(503, "Helper not connected to OneDrive yet. Open the /setup link.");
      return requestTokens(env, { grant_type: "refresh_token", refresh_token: refreshToken });
    })().finally(() => {
      env.tokenRefresh = null;
    });
  }
  return env.tokenRefresh;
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
    duration: file.video?.duration ? Math.round(file.video.duration / 1000) : null, // seconds
    added: file.createdDateTime || null,
    fourCC: file.video?.fourCC || null, // e.g. "hev1" HEVC that iPhone can't play in the browser
    thumbnail: null, // filled in by videosIn (a helper link)
  };
}

// Posters: a picture (or PDF) next to a video with the same name, like "Inception.jpg"
// for "Inception.mp4" ("Inception-poster.jpg" also works). OneDrive makes a preview image
// of it, which we use as the cover. A "poster", "cover" or "folder" picture is the
// folder's cover (and the poster when the folder holds just one video).
const POSTER_EXT = ["jpg", "jpeg", "png", "webp", "gif", "heic", "pdf"];
const FOLDER_COVER_NAMES = ["poster", "cover", "folder"];

function baseName(name) {
  return name.replace(/\.[^.]+$/, "").trim().toLowerCase();
}

// Pictures go through the helper (/api/thumb): OneDrive's own picture links point to
// hosts the app may not load, and they expire. The link is signed, so it only works
// for pictures this helper listed (from the Media folder).
function hasPicture(file) {
  return Boolean(file?.thumbnails?.length);
}

async function pictureUrl(file, driveId, env) {
  if (!hasPicture(file)) return null;
  // v changes only when the picture changes, so phones can keep their copy for good.
  const version = (await sha256(file.cTag || file.eTag || file.lastModifiedDateTime || "")).slice(0, 6);
  const v = base64url(version);
  const params = new URLSearchParams({ id: file.id, drive: driveId, v, s: await sign(`thumb|${driveId}|${file.id}`, env) });
  return `${env.origin}/api/thumb?${params}`;
}

async function thumb(url, env, cors = {}) {
  const id = url.searchParams.get("id");
  const drive = url.searchParams.get("drive");
  if (!/^[\w!.~=-]{1,400}$/.test(id || "") || !/^[\w!.~=-]{1,400}$/.test(drive || "")) throw httpError(400, "Bad picture id");
  if (!(await sameText(url.searchParams.get("s") || "", await sign(`thumb|${drive}|${id}`, env)))) throw httpError(404, "Picture not found");
  const response = await fetch(`${GRAPH}/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(id)}/thumbnails/0/large/content`, {
    headers: { Authorization: `Bearer ${await getAccessToken(env)}` },
  });
  const type = response.headers.get("Content-Type") || "";
  // Only ever hand out pictures.
  if (!response.ok || !type.startsWith("image/")) throw httpError(404, "Picture not found");
  return new Response(response.body, {
    headers: {
      ...cors, // lets the app's service worker keep a copy on the phone
      "Content-Type": type,
      // Links carry v= (changes when the picture changes), so a copy can be kept for a year.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

// In a gallery (folder) called "From":
//   From.png or From_cover.png (or poster/cover/folder.png) = the gallery's cover
//   From_poster.png = poster for every video there that has no picture of its own
//   <video name>.png, <video name>_poster.png = that video's poster
// Names are matched ignoring upper/lower case; "_", "-", "." or a space before cover/poster all work.
const SEP = "[\\s._-]*";

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findPosters(files, folderName = "") {
  const byName = new Map();
  let cover = null;
  let galleryPoster = null;
  let firstVideoCover = null; // "<video>_cover.png", used for the gallery if it has no cover
  const folder = escapeRegex(folderName.trim().toLowerCase());
  const isCover = folder ? new RegExp(`^${folder}(${SEP}cover)?$`) : null;
  const isGalleryPoster = folder ? new RegExp(`^${folder}${SEP}poster$`) : null;
  for (const file of files) {
    const ext = (file.name.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
    if (!file.file || isVideo(file) || !POSTER_EXT.includes(ext)) continue;
    if (!hasPicture(file)) continue;
    const base = baseName(file.name);
    if (FOLDER_COVER_NAMES.includes(base) || isCover?.test(base)) cover = file;
    else if (isGalleryPoster?.test(base)) galleryPoster = file;
    else {
      const key = base.replace(new RegExp(`${SEP}(poster|cover)$`), "");
      const isVideoCover = new RegExp(`${SEP}cover$`).test(base);
      if (isVideoCover) firstVideoCover ||= file;
      // A "_poster" picture wins over a "_cover" one for the same video.
      if (!byName.has(key) || !isVideoCover) byName.set(key, file);
    }
  }
  return { byName, cover: cover || firstVideoCover, galleryPoster };
}

// Videos in one folder, each with its poster if there is one.
async function videosIn(files, driveId, folderName, env) {
  const { byName, cover, galleryPoster } = findPosters(files, folderName);
  const videoFiles = files.filter(isVideo);
  const videos = await Promise.all(
    videoFiles.map(async (f) => {
      const video = toVideo(f, driveId);
      const title = video.title.trim().toLowerCase();
      const sameAsFolder = title === folderName?.trim().toLowerCase() ? cover : null;
      let posterFile = byName.get(title) || sameAsFolder || galleryPoster || null;
      if (!posterFile && cover && videoFiles.length === 1) posterFile = cover;
      video.thumbnail = await pictureUrl(f, driveId, env);
      video.poster = await pictureUrl(posterFile, driveId, env);
      return video;
    })
  );
  return { videos: videos.sort(byTitle), cover: await pictureUrl(cover || galleryPoster, driveId, env) };
}

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });

// Rows: videos directly in Media first, then one row per subfolder (A–Z).
// Videos in folders inside a gallery, e.g. From/Season 4/From EP-01.mp4. Each video gets
// season: "Season 4" (or "Show · Season 1" two levels down), sorted by season, then episode.
async function nestedVideos(files, driveId, path, env, budget) {
  if (path.length >= 2) return [];
  // Real folders only: a shortcut (remoteItem) could point outside Media.
  const subfolders = files.filter((item) => item.folder && !item.remoteItem).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const found = [];
  for (const sub of subfolders) {
    if (budget.left <= 0) {
      budget.partial = true; // too many folders to read in one go
      break;
    }
    budget.left--;
    const inner = await listChildren(driveId, sub.id, env);
    const label = [...path, sub.name];
    const { videos } = await videosIn(inner, driveId, sub.name, env);
    found.push(...videos.map((video) => ({ ...video, season: label.join(" · ") })));
    found.push(...(await nestedVideos(inner, driveId, label, env, budget)));
  }
  return found;
}

async function loadLibrary(env) {
  const folderName = env.MEDIA_FOLDER || "Media";
  const media = await graphGet(`/me/drive/root:/${encodeURIComponent(folderName)}`, env);
  if (!media) return { folder: folderName, rows: null };

  const driveId = media.parentReference.driveId;
  const children = await listChildren(driveId, media.id, env);

  const loose = (await videosIn(children, driveId, folderName, env)).videos;
  const folders = children.filter((item) => item.folder);

  // Folders inside a gallery (like "Season 4") are read too, up to 2 levels deep.
  // The free plan allows 50 OneDrive calls per request, so deeper reading stops at a budget.
  const budget = { left: 40 - folders.length };
  const folderRows = await Promise.all(
    folders.map(async (folder) => {
      const files = await listChildren(driveId, folder.id, env);
      const { videos, cover } = await videosIn(files, driveId, folder.name, env);
      const nested = await nestedVideos(files, driveId, [], env, budget);
      return { name: folder.name, videos: [...videos, ...nested], cover };
    })
  );

  const rows = folderRows.filter((row) => row.videos.length).sort((a, b) => a.name.localeCompare(b.name));
  if (loose.length) rows.unshift({ name: folderName, videos: loose });
  return budget.partial ? { folder: folderName, rows, partial: true } : { folder: folderName, rows };
}

// ---------- Playing a video ----------

// OneDrive's temporary download link for a file. Usually it's in the item itself;
// if Microsoft leaves it out, ask the /content address, which redirects to it.
async function downloadLink(item, env) {
  if (item["@microsoft.graph.downloadUrl"]) return item["@microsoft.graph.downloadUrl"];
  const itemPath = `/drives/${encodeURIComponent(item.parentReference.driveId)}/items/${encodeURIComponent(item.id)}`;
  const response = await fetch(`${GRAPH}${itemPath}/content`, {
    headers: { Authorization: `Bearer ${await getAccessToken(env)}` },
    redirect: "manual",
  });
  const location = response.headers.get("Location");
  if (!location) throw httpError(502, `OneDrive gave no download link (${response.status})`);
  return location;
}

// Only videos inside the Media folder (or its subfolders) may be played.
// Anything else, like your documents or photos, gets "not found".
async function mediaVideo(drive, id, env) {
  const item = await graphGet(`/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(id)}`, env);
  if (!item || !item.file || !isVideo(item) || !(await insideMedia(item, env))) throw httpError(404, "Video not found");
  return item;
}

async function insideMedia(item, env) {
  const name = env.MEDIA_FOLDER || "Media";
  const media = await graphGet(`/me/drive/root:/${encodeURIComponent(name)}?$select=id,parentReference`, env);
  if (!media) return false;
  // Must be in YOUR drive (not a shared folder that also has a "Media" folder).
  const mediaDrive = media.parentReference?.driveId;
  if (mediaDrive && String(item.parentReference?.driveId).toLowerCase() !== mediaDrive.toLowerCase()) return false;
  const path = item.parentReference?.path;
  if (path) {
    // Looks like "/drive/root:/Media/Movies" or "/drives/<id>/root:/Media"
    const folder = name.toLowerCase();
    const inside = decodeURIComponent(path).toLowerCase().split("root:")[1] ?? "";
    return inside === `/${folder}` || inside.startsWith(`/${folder}/`);
  }
  // No path given: walk up the parent folders (at most 5) looking for Media.
  let parent = item.parentReference;
  for (let hop = 0; parent?.id && hop < 5; hop++) {
    if (parent.id === media.id) return true;
    const up = await graphGet(`/drives/${encodeURIComponent(parent.driveId)}/items/${encodeURIComponent(parent.id)}?$select=id,parentReference`, env);
    parent = up?.parentReference;
  }
  return false;
}

// Send the video player straight to OneDrive's temporary download link (valid ~1 hour).
// The video itself never goes through this helper, so it stays fast and free.
async function stream(url, env, cors) {
  const id = url.searchParams.get("id");
  const drive = url.searchParams.get("drive");
  if (!/^[\w!.~=-]{1,400}$/.test(id || "") || !/^[\w!.~=-]{1,400}$/.test(drive || "")) throw httpError(400, "Bad video id");
  const link = await downloadLink(await mediaVideo(drive, id, env), env);
  // ?format=json gives the app the direct link (used for "Open in VLC").
  if (url.searchParams.get("format") === "json") return json({ url: link }, cors);
  return new Response(null, { status: 302, headers: { Location: link, "Cache-Control": "no-store" } });
}

// ---------- Profiles ("Who's watching?") and progress that follows you across devices ----------
// Profiles are for convenience, not security: anyone with the PIN can pick any profile.
// Everything is checked and capped so a pass can't fill storage or use up the daily writes.

const DEFAULT_PROFILES = [{ id: "p1", name: "Abhiram" }, { id: "p2", name: "Guest" }];
const PROFILE_ID = /^p[1-6]$/;
const STATE_KEY = /^[\w!.~=-]{1,120}$/; // real keys are driveId!itemId, about 40 characters
const MAX_STATE_ITEMS = 1000;
const MAX_LIST_ITEMS = 500;
const MAX_STATE_BYTES = 64 * 1024;
const YEAR_MS = 365 * 24 * 3600 * 1000;

// Read a small body. Too big = 413 (checked from Content-Length first when it is given).
async function readSmallBody(request, max) {
  if (request.headers.has("Content-Length") && !(Number(request.headers.get("Content-Length")) <= max)) throw httpError(413, "Too big");
  // No size given (possible over HTTP/2 and 3): read it, but stop as soon as it's too big.
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      reader.cancel().catch(() => {});
      throw httpError(413, "Too big");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw httpError(400, "Bad JSON");
  }
}

async function readProfiles(env) {
  const saved = JSON.parse((await env.TOKENS.get("profiles")) || "null");
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_PROFILES;
}

function cleanName(name) {
  return typeof name === "string" ? name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 20) : "";
}

// GET: the list. POST { profiles: [{ id, name }] }: rename or add (at most 6).
async function profilesRoute(request, env, cors) {
  if (request.method === "GET") return json({ profiles: await readProfiles(env) }, cors);
  if (request.method !== "POST") throw httpError(405, "Use GET or POST");
  const { profiles } = parseJson(await readSmallBody(request, 4096)) || {};
  if (!Array.isArray(profiles) || !profiles.length || profiles.length > 6) throw httpError(400, "1 to 6 profiles");
  const ids = new Set();
  const list = profiles.map((p) => {
    const id = p?.id, name = cleanName(p?.name);
    if (!PROFILE_ID.test(id || "") || !name || ids.has(id)) throw httpError(400, "Bad profile");
    ids.add(id);
    return { id, name };
  });
  if (JSON.stringify(list) !== JSON.stringify(await readProfiles(env))) await env.TOKENS.put("profiles", JSON.stringify(list));
  return json({ profiles: list }, cors);
}

function emptyState() {
  return { v: 1, items: {}, list: {} };
}

function validEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const at = Number(entry.at), s = Number(entry.s ?? 0), d = Number(entry.d ?? 0);
  if (![at, s, d].every(Number.isFinite) || at <= 0 || s < 0 || d < 0 || s > 1e6 || d > 1e6) return null;
  const clean = { s: Math.round(s), d: Math.round(d), at: Math.round(at) };
  if (entry.done) clean.done = true;
  if (entry.hidden) clean.hidden = true;
  if ("on" in entry) clean.on = Boolean(entry.on);
  return clean;
}

// Newest change wins, key by key. Returns true if anything changed.
function mergeInto(target, changes, now) {
  let changed = false;
  for (const [key, raw] of Object.entries(changes || {})) {
    const entry = validEntry(raw);
    if (!STATE_KEY.test(key) || !entry) throw httpError(400, "Bad change");
    entry.at = Math.min(entry.at, now); // a phone with a wrong clock can't win forever
    const old = target[key];
    // Only the time changed, within a minute: nothing new to save (protects the daily writes).
    const sameAsOld = old && ["s", "d", "done", "hidden", "on"].every((f) => old[f] === entry[f]);
    if (sameAsOld && entry.at - old.at < 60_000) continue;
    if (!old || entry.at > old.at) {
      target[key] = entry;
      changed = true;
    }
  }
  return changed;
}

function prune(items, now, max = MAX_STATE_ITEMS) {
  const keys = Object.keys(items).filter((key) => {
    if (now - items[key].at > YEAR_MS) {
      delete items[key];
      return false;
    }
    return true;
  });
  if (keys.length > max) {
    keys.sort((a, b) => items[a].at - items[b].at).slice(0, keys.length - max).forEach((key) => delete items[key]);
  }
}

// GET /api/state?p=p1 (Bearer pass) or POST /api/state { p, changes: { items, list }, t? }.
// sendBeacon can't send headers, so a POST may carry the pass as "t" in the body.
async function stateRoute(request, url, env, cors) {
  const header = request.headers.get("Authorization")?.replace("Bearer ", "");
  if (request.method === "GET") {
    await requirePass(header, env);
    const p = url.searchParams.get("p") || "";
    if (!(await readProfiles(env)).some((x) => x.id === p)) throw httpError(400, "Unknown profile");
    return json(JSON.parse((await env.TOKENS.get(`state:${p}`)) || "null") || emptyState(), cors);
  }
  if (request.method !== "POST") throw httpError(405, "Use GET or POST");
  const body = parseJson(await readSmallBody(request, 32 * 1024));
  await requirePass(header || body?.t, env);
  const p = body?.p || "";
  if (!(await readProfiles(env)).some((x) => x.id === p)) throw httpError(400, "Unknown profile");
  const items = body.changes?.items || {}, list = body.changes?.list || {};
  if (Object.keys(items).length + Object.keys(list).length > 200) throw httpError(400, "Too many changes");

  const now = Date.now();
  const state = JSON.parse((await env.TOKENS.get(`state:${p}`)) || "null") || emptyState();
  const changed = mergeInto(state.items, items, now) | mergeInto(state.list, list, now);
  if (changed) {
    prune(state.items, now);
    prune(state.list, now, MAX_LIST_ITEMS);
    if (JSON.stringify(state).length > MAX_STATE_BYTES) throw httpError(413, "Too much saved for this profile");
    try {
      await env.TOKENS.put(`state:${p}`, JSON.stringify(state));
    } catch (error) {
      console.error(error);
      throw httpError(429, "Busy, try again soon"); // KV allows 1 write per second per key
    }
  }
  return json(state, cors);
}

// ---------- Connect hub (live devices and remote control) ----------

// Opens a WebSocket to the household's hub. The pass comes as a WebSocket subprotocol
// ("pass.<pass>"), so it never appears in an address, and it's checked before connecting.
async function connect(request, env) {
  if (request.headers.get("Upgrade") !== "websocket") throw httpError(426, "WebSocket only");
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) throw httpError(403, "Not allowed");
  if (!env.HUB) throw httpError(404, "Not found");
  const protocols = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((p) => p.trim());
  const pass = protocols.find((p) => p.startsWith("pass."))?.slice(5) || "";
  await requirePass(pass, env);
  const headers = new Headers({
    Upgrade: "websocket",
    "X-Pass-Exp": pass.split(".")[0],
    "X-Client-IP": request.headers.get("CF-Connecting-IP") || "?",
  });
  const hub = env.HUB.get(env.HUB.idFromName("home"));
  return hub.fetch("https://hub/connect", { headers });
}
