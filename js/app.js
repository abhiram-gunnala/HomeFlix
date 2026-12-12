// The screen: PIN, banner, rows of cards, search and the video player.
// Data comes from OneDrive through your Cloudflare Worker (api.js).
// Until the worker address is set in config.js, it shows sample data so you can see the layout.

const SAMPLE_ROWS = [
  { name: "Movies",      videos: ["The Long Road", "Monsoon Nights", "City of Lights", "Old Friends", "The Last Train"] },
  { name: "Home Videos", videos: ["Beach trip", "Birthday party", "New Year 2026", "Copenhagen walk"] },
  { name: "Courses",     videos: ["Lesson 1: Basics", "Lesson 2: Layout", "Lesson 3: JavaScript"] },
].map((row) => ({ ...row, videos: row.videos.map((title) => ({ title, sample: true })) }));

// Shortcut so we don't type document.getElementById everywhere.
const $ = (id) => document.getElementById(id);

// iPhone and iPad (iPads can report themselves as a Mac with a touch screen).
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// File types Safari on iPhone/iPad can't play.
const IOS_UNPLAYABLE = ["mkv", "avi", "wmv", "flv", "mpg", "mpeg", "vob", "ts", "m2ts", "divx", "rmvb"];

// The rows currently on screen (sample or real), used by the banner's Shuffle.
let currentRows = [];

$("app-name").textContent = CONFIG.appName;
document.title = CONFIG.appName;

// ---------- Small helpers ----------

// Turns any text into a number, so each title always gets the same colour.
function hashText(text) {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash;
}

// A two-colour gradient picked from the title. Used when there's no thumbnail.
function gradientFor(title) {
  const hue = hashText(title) % 360;
  return `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${(hue + 50) % 360} 70% 25%))`;
}

// Pick an icon from the folder name.
function iconFor(folderName) {
  const name = folderName.toLowerCase();
  if (/continue/.test(name)) return "⏯️";
  if (/movie|film|cinema|media/.test(name)) return "🎬";
  if (/home|family|personal/.test(name)) return "🏠";
  if (/course|lesson|learn|class|tutorial/.test(name)) return "🎓";
  if (/show|series|tv|season/.test(name)) return "📺";
  if (/music|song|concert/.test(name)) return "🎵";
  return "📁";
}

// Pop up a short message at the bottom for a few seconds.
let toastTimer;
function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
}

// ---------- Cards and rows ----------

// Build one card. textContent (not innerHTML) so a file name can never inject HTML.
function renderCard(video, row) {
  const card = document.createElement("button");
  card.className = "card";
  card.dataset.title = video.title.toLowerCase(); // used by search
  card.setAttribute("aria-label", `Play ${video.title}`);

  const art = document.createElement("div");
  art.className = "card-art";
  if (video.thumbnail) {
    // The gradient underneath shows if the thumbnail link has expired.
    art.style.backgroundImage = `url("${video.thumbnail}"), ${gradientFor(video.title)}`;
    art.classList.add("has-thumb");
  } else {
    art.style.background = gradientFor(video.title);
    const icon = document.createElement("span");
    icon.className = "card-icon";
    icon.textContent = iconFor(row.name);
    art.appendChild(icon);
  }

  const playIcon = document.createElement("span");
  playIcon.className = "card-play";
  playIcon.textContent = "▶";
  art.appendChild(playIcon);

  // Thin red bar showing how far you've watched.
  const progress = Player.progressOf(video);
  if (progress > 0.02) {
    const bar = document.createElement("span");
    bar.className = "card-progress";
    bar.style.width = `${Math.min(progress, 1) * 100}%`;
    art.appendChild(bar);
  }

  const label = document.createElement("span");
  label.className = "card-title";
  label.textContent = video.title;

  card.append(art, label);
  card.addEventListener("click", () => Player.open(video));
  return card;
}

// Build one row: heading, a strip of cards, and left/right arrows.
function renderRow(row) {
  const section = document.createElement("section");
  section.className = "row";

  const heading = document.createElement("h2");
  const name = document.createElement("span");
  name.textContent = `${iconFor(row.name)} ${row.name}`;
  const count = document.createElement("small");
  count.textContent = `${row.videos.length} video${row.videos.length === 1 ? "" : "s"}`;
  heading.append(name, " ", count);

  const wrap = document.createElement("div");
  wrap.className = "strip-wrap";

  const strip = document.createElement("div");
  strip.className = "strip";
  for (const video of row.videos) strip.appendChild(renderCard(video, row));
  wrap.appendChild(strip);

  // Arrows scroll the strip by most of its visible width.
  for (const dir of [-1, 1]) {
    const arrow = document.createElement("button");
    arrow.className = `arrow ${dir < 0 ? "left" : "right"}`;
    arrow.setAttribute("aria-label", dir < 0 ? "Scroll left" : "Scroll right");
    arrow.textContent = dir < 0 ? "‹" : "›";
    arrow.addEventListener("click", () =>
      strip.scrollBy({ left: dir * strip.clientWidth * 0.8, behavior: "smooth" })
    );
    wrap.appendChild(arrow);
  }

  section.append(heading, wrap);
  return section;
}

// Videos you started but didn't finish, most recent first.
function continueWatching(rows) {
  const seen = new Set();
  return rows
    .flatMap((row) => row.videos)
    .filter((video) => {
      if (!video.id || seen.has(video.id)) return false;
      seen.add(video.id);
      const progress = Player.progressOf(video);
      return progress > 0.02 && progress < 0.95;
    })
    .sort((a, b) => (Player.savedPosition(b).at || 0) - (Player.savedPosition(a).at || 0))
    .slice(0, 20);
}

function showRows(rows) {
  currentRows = rows;
  const started = continueWatching(rows);
  const all = started.length ? [{ name: "Continue watching", videos: started }, ...rows] : rows;
  $("rows").replaceChildren(...all.map(renderRow));
  $("search").disabled = rows.length === 0;
}

// Grey placeholder rows while OneDrive is loading.
function showLoading() {
  const skeleton = document.createElement("section");
  skeleton.className = "row";
  skeleton.innerHTML = `<h2 class="skeleton-text"></h2><div class="strip">${'<div class="card skeleton"></div>'.repeat(6)}</div>`;
  $("rows").replaceChildren(skeleton, skeleton.cloneNode(true));
}

// ---------- Banner ----------

// Fill the banner with a message (signed out, errors) or a featured video.
function setHero({ tag = "", title, text = "", buttons = [] }) {
  $("hero-tag").textContent = tag;
  $("hero-title").textContent = title;
  $("hero-text").textContent = text;
  $("hero").style.setProperty("--hero-bg", gradientFor(title));
  $("hero-buttons").replaceChildren(
    ...buttons.map(({ label, style, onClick }) => {
      const button = document.createElement("button");
      button.className = `btn ${style}`;
      button.textContent = label;
      button.addEventListener("click", onClick);
      return button;
    })
  );
}

function feature(video, rowName) {
  const resuming = Player.progressOf(video) > 0.02;
  setHero({
    tag: resuming ? "⏯️ Continue watching" : `${iconFor(rowName)} ${rowName}`,
    title: video.title,
    text: resuming
      ? `${Math.round(Player.progressOf(video) * 100)}% watched. Pick up where you left off.`
      : "Your own videos, from OneDrive, on every screen at home.",
    buttons: [
      { label: resuming ? "▶ Resume" : "▶ Play", style: "btn-play", onClick: () => Player.open(video) },
      { label: "⇅ Shuffle", style: "btn-ghost", onClick: featureRandom },
    ],
  });
}

// The banner shows what you were last watching, otherwise a random video.
function featureLatest() {
  const latest = continueWatching(currentRows)[0];
  if (latest) feature(latest, "");
  else featureRandom();
}

function featureRandom() {
  if (currentRows.length === 0) return;
  const row = currentRows[Math.floor(Math.random() * currentRows.length)];
  const video = row.videos[Math.floor(Math.random() * row.videos.length)];
  feature(video, row.name);
}

// ---------- Search ----------

$("search").addEventListener("input", (event) => {
  const query = event.target.value.trim().toLowerCase();
  let anyVisible = false;
  for (const section of document.querySelectorAll("#rows .row")) {
    let rowVisible = false;
    for (const card of section.querySelectorAll(".card")) {
      const match = card.dataset.title.includes(query);
      card.hidden = !match;
      rowVisible ||= match;
    }
    section.hidden = !rowVisible;
    anyVisible ||= rowVisible;
  }
  $("hero").hidden = query !== "";
  document.body.classList.toggle("searching", query !== "");
  $("empty").hidden = anyVisible;
});

// Top bar turns solid once you scroll down, so it stays readable.
window.addEventListener("scroll", () => {
  $("topbar").classList.toggle("solid", window.scrollY > 20);
});

// ---------- Video player ----------

const Player = {
  current: null,
  saveTimer: null,

  // Where you stopped, saved on this device: { seconds, duration, at }.
  savedPosition(video) {
    return JSON.parse(localStorage.getItem(`pos:${video.id}`) || "null");
  },

  progressOf(video) {
    const saved = video.id && this.savedPosition(video);
    return saved ? saved.seconds / saved.duration : 0;
  },

  async open(video) {
    if (video.sample) {
      showToast("This is sample data. Your own videos appear once the helper is set up.");
      return;
    }
    const element = $("player-video");
    this.current = video;
    $("player-title").textContent = video.title;
    $("player").hidden = false;
    $("player-fallback").hidden = true;
    element.hidden = false;
    document.body.classList.add("no-scroll");

    // iPhone/iPad browsers can't play these at all, so offer VLC straight away.
    this.triedDirect = false;
    this.directLink = null;
    if (IS_IOS && IOS_UNPLAYABLE.includes(video.ext)) {
      Api.directUrl(video)
        .then((link) => this.showFallback(video, link))
        .catch((error) => this.showFallback(video, null, `Couldn't load this video: ${error.message}`));
      return;
    }

    // Continue where you left off (unless you were at the very end).
    const saved = this.savedPosition(video);
    element.onloadedmetadata = () => {
      if (saved && saved.seconds < element.duration - 10) element.currentTime = saved.seconds;
    };
    // Phones: play full screen. On iPhone, a video without "playsinline" opens in the
    // built-in full-screen player by itself when play() starts (calling
    // webkitEnterFullscreen before the video has loaded throws an error on iOS).
    const phone = window.matchMedia("(max-width: 600px), (max-height: 500px)").matches;
    element.playsInline = !(phone && IS_IOS);
    element.src = Api.streamUrl(video);
    if (phone && !IS_IOS) element.requestFullscreen?.().catch(() => {}); // Android

    // Save the position every 5 seconds while it plays.
    clearInterval(this.saveTimer);
    this.saveTimer = setInterval(() => this.save(), 5000);

    try {
      await element.play();
    } catch (error) {
      // NotAllowedError = the browser wants a tap first (the controls are there for that).
      // Loading problems are handled by the video's "error" event.
      if (!["NotAllowedError", "NotSupportedError", "AbortError"].includes(error.name)) {
        console.error(error);
        showToast("Couldn't play this video. Check your connection and try again.");
      }
    }

  },

  // The video failed to load. Find out why: a problem getting the file, or a format
  // this browser can't play. Before giving up, try OneDrive's direct link once
  // (some phones don't like being redirected).
  async handleError(video) {
    if (this.current !== video) return;
    if (this.triedDirect) return this.showFallback(video, this.directLink);
    let link;
    try {
      link = await Api.directUrl(video);
    } catch (error) {
      console.error(error);
      if (this.current !== video) return;
      if (error.status === 401) {
        this.close();
        Api.forget();
        await askForPin("Please enter the PIN again.");
        return start();
      }
      const reason = error instanceof TypeError ? "Couldn't reach the helper. Check your connection." : error.message;
      return this.showFallback(video, null, `Couldn't load this video: ${reason}`);
    }
    if (this.current !== video) return;
    this.triedDirect = true;
    this.directLink = link;
    const element = $("player-video");
    element.src = link;
    element.play().catch(() => {}); // if the phone wants a tap, the controls are there
  },

  // Show a message instead of the video, with "Open in VLC" when we have the link.
  showFallback(video, link, message) {
    if (this.current !== video) return;
    const element = $("player-video");
    element.pause();
    element.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    let text = message;
    if (!text && IOS_UNPLAYABLE.includes(video.ext)) {
      text = `${IS_IOS ? "iPhone and iPad" : "This browser"} can't play .${video.ext} files here. MP4 (H.264) works best.`;
    } else if (!text) {
      // Say exactly what the player reported, so the cause can be found.
      const err = element.error;
      const kinds = { 1: "stopped", 2: "network problem", 3: "couldn't decode the video", 4: "file or format not supported" };
      const detail = err ? `error ${err.code}: ${kinds[err.code] || "unknown"}${err.message ? ` (${err.message})` : ""}` : "unknown error";
      text = `This video wouldn't play (${detail}). Try VLC below, or send this message to your developer.`;
    }
    $("player-fallback-text").textContent = text;
    const vlc = $("player-vlc");
    vlc.onclick = null;
    if (link) {
      vlc.href = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(link)}`;
      vlc.textContent = "▶ Open in VLC";
    } else {
      vlc.href = "#";
      vlc.textContent = "↻ Try again";
      vlc.onclick = (event) => {
        event.preventDefault();
        this.open(video);
      };
    }
    $("player-fallback").hidden = false;
  },

  save() {
    const element = $("player-video");
    if (!this.current || !element.duration) return;
    localStorage.setItem(
      `pos:${this.current.id}`,
      JSON.stringify({ seconds: element.currentTime, duration: element.duration, at: Date.now() })
    );
  },

  close() {
    // Leave full screen first, so the screen underneath (e.g. the PIN box) can be tapped.
    const video = $("player-video");
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
    this.save();
    clearInterval(this.saveTimer);
    const element = $("player-video");
    element.pause();
    element.removeAttribute("src");
    element.load(); // stops the download
    $("player").hidden = true;
    document.body.classList.remove("no-scroll");
    this.current = null;
    // Refresh progress bars, Continue watching and the banner (unless showing sample data).
    if (currentRows.length) {
      showRows(currentRows);
      featureLatest();
    }
  },
};

// Leaving full screen on a phone takes you back to the list.
$("player-video").addEventListener("webkitendfullscreen", () => Player.close()); // iPhone
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && Player.current && window.matchMedia("(max-width: 600px)").matches) Player.close();
});
// Finished a video: save it as watched and go back to the list.
$("player-video").addEventListener("ended", () => Player.close());

$("player-close").addEventListener("click", () => Player.close());
$("player-video").addEventListener("error", () => {
  if (Player.current && $("player-video").getAttribute("src")) Player.handleError(Player.current);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("player").hidden) Player.close();
});

// ---------- Start-up ----------

function showRetry(tag, title, text) {
  showRows([]);
  setHero({
    tag,
    title,
    text,
    buttons: [{ label: "↻ Try again", style: "btn-ghost", onClick: () => location.reload() }],
  });
}

// ---------- PIN screen ----------

// Show the PIN screen and wait until a correct PIN is entered.
function askForPin(message = "") {
  return new Promise((resolve) => {
    const form = $("pin-form");
    const input = $("pin-input");
    $("pin").hidden = false;
    $("pin-error").textContent = message;
    input.value = "";
    setTimeout(() => input.focus(), 50);

    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector("button");
      button.disabled = true;
      $("pin-error").textContent = "";
      try {
        await Api.unlock(input.value.trim());
        $("pin").hidden = true;
        resolve();
      } catch (error) {
        $("pin-error").textContent = error.message;
        input.value = "";
        input.focus();
      } finally {
        button.disabled = false;
      }
    };
  });
}

// ---------- Start-up ----------

// The list from last time is saved on this device, so the app opens instantly.
// Then the newest list is fetched in the background.
function cachedLibrary() {
  return JSON.parse(localStorage.getItem("library") || "null");
}

function showLibrary(data, { refreshHero = true } = {}) {
  if (data.rows === null) {
    showRetry(
      "Folder not found",
      `No "${data.folder}" folder`,
      `Create a folder called "${data.folder}" at the top of your OneDrive, with your videos or subfolders like Movies inside.`
    );
  } else if (data.rows.length === 0) {
    showRetry("Almost there", "No videos yet", `Put some videos in "${data.folder}" (or in subfolders) and they'll show up here.`);
  } else {
    showRows(data.rows);
    if (refreshHero) featureLatest();
  }
}

// Fetch the newest list. Returns true if something changed.
async function refreshLibrary() {
  const data = await Api.library();
  const changed = JSON.stringify(data) !== localStorage.getItem("library");
  localStorage.setItem("library", JSON.stringify(data));
  return { data, changed };
}

async function start() {
  // No helper address yet: show the sample layout.
  if (!Api.isConfigured()) {
    showRows(SAMPLE_ROWS);
    featureRandom();
    return;
  }

  if (!Api.pass) await askForPin();

  const cached = cachedLibrary();
  if (cached) {
    showLibrary(cached);
  } else {
    setHero({ tag: "Loading", title: "Getting your videos…", text: "Reading your OneDrive." });
    showLoading();
  }

  try {
    const { data, changed } = await refreshLibrary();
    // Only redraw if something changed (and you're not in the middle of a search).
    if (!cached || (changed && !$("search").value)) showLibrary(data, { refreshHero: !cached });
  } catch (error) {
    console.error(error);
    if (error.status === 401) {
      // Pass expired or the PIN was changed: ask again.
      Api.forget();
      localStorage.removeItem("library");
      await askForPin("Please enter the PIN again.");
      return start();
    }
    if (!cached) showRetry("Something went wrong", "Couldn't load your videos", error.message);
    else showToast(updateProblem(error));
  }
}

// A short, honest message for why the list couldn't be updated.
function updateProblem(error) {
  if (!navigator.onLine) return "You're offline. Showing your videos from last time.";
  if (error instanceof TypeError) return "Couldn't reach the helper. Showing your videos from last time.";
  return `Couldn't update: ${error.message}. Showing your videos from last time.`;
}

// The ↻ button: look for newly added videos.
$("refresh").addEventListener("click", async () => {
  if (!Api.isConfigured() || !Api.pass) return;
  const button = $("refresh");
  button.classList.add("spinning");
  try {
    const { data, changed } = await refreshLibrary();
    if (changed) showLibrary(data, { refreshHero: false });
    showToast(changed ? "Updated with your latest videos." : "Everything is up to date.");
  } catch (error) {
    if (error.status === 401) {
      Api.forget();
      localStorage.removeItem("library");
      await askForPin("Please enter the PIN again.");
      start();
    } else {
      showToast(updateProblem(error));
    }
  } finally {
    button.classList.remove("spinning");
  }
});

start();

// Register the service worker (sw.js) so the app can be installed and opens fast.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((error) => console.warn("Service worker:", error));
}
