// The screen: PIN, banner, rows of cards, search and the video player.
// Data comes from OneDrive through your Cloudflare Worker (api.js).
// Until the worker address is set in config.js, it shows sample data so you can see the layout.

const SAMPLE_ROWS = [
  { name: "Movies",      videos: ["The Long Road", "Monsoon Nights", "City of Lights", "Old Friends", "The Last Train"] },
  { name: "Home Videos", videos: ["Beach trip", "Birthday party", "New Year 2026", "Copenhagen walk"] },
  { name: "Courses",     videos: ["Lesson 1: Basics", "Lesson 2: Layout", "Lesson 3: JavaScript"] },
].map((row) => ({ ...row, videos: row.videos.map((title) => ({ title, sample: true })) }));

// Small line icons (drawn here, so they look the same on every device).
const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  folders: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  play: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>',
  devices: '<rect x="2" y="4" width="14" height="10" rx="1.5"/><path d="M6 18h6"/><rect x="17" y="8" width="5" height="11" rx="1.2"/>',
  forward: '<path d="M13 6l6 6-6 6M5 6l6 6-6 6"/>',
  rewind: '<path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  airplay: '<path d="M5 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-1"/><path d="M12 15l5 6H7z" fill="currentColor"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  cast: '<path d="M3 17a4 4 0 0 1 4 4M3 13a8 8 0 0 1 8 8M3 9V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-6"/><circle cx="3.5" cy="20.5" r=".5" fill="currentColor"/>',
};
// A picture above the Resume / Up next buttons: the poster (tall) or video picture (wide).
function setPanelArt(element, video) {
  const url = Api.picture(video.poster || video.thumbnail);
  element.hidden = !url;
  element.classList.toggle("wide", !video.poster);
  element.style.backgroundImage = url ? `url("${url}")` : "";
}

// A button's content: an icon and a label.
function setButton(element, iconName, text) {
  element.innerHTML = icon(iconName);
  element.append(document.createTextNode(text));
}

function icon(name) {
  return `<svg class="svg-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

// Shortcut so we don't type document.getElementById everywhere.
const $ = (id) => document.getElementById(id);

// iPhone and iPad (iPads can report themselves as a Mac with a touch screen).
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// File types Safari on iPhone/iPad can't play.
const IOS_UNPLAYABLE = ["mkv", "avi", "wmv", "flv", "mpg", "mpeg", "vob", "ts", "m2ts", "divx", "rmvb"];

// Will this video need VLC on this device? (.mkv etc., or HEVC stored as "hev1",
// which Safari can't play; "hvc1" HEVC is fine.)
function needsVlc(video) {
  return IS_IOS && (IOS_UNPLAYABLE.includes(video.ext) || /^hev1$/i.test(video.fourCC || ""));
}

// Lock screen / Control Center: show the title and folder, and make the buttons work.
function neighbour(video, step) {
  const row = currentRows.find((r) => r.name === video?.folder);
  const index = row ? row.videos.findIndex((v) => v.id === video.id) : -1;
  return index >= 0 ? row.videos[index + step] || null : null;
}

// Keeps the lock-screen progress bar right (at most once a second).
let lastPosition = 0;
function updatePosition(force = false) {
  const element = $("player-video");
  if (!navigator.mediaSession?.setPositionState || !(element.duration > 0) || !isFinite(element.duration)) return;
  if (!force && Date.now() - lastPosition < 1000) return;
  lastPosition = Date.now();
  try {
    navigator.mediaSession.setPositionState({ duration: element.duration, position: Math.min(element.currentTime, element.duration), playbackRate: element.playbackRate || 1 });
  } catch { /* ignore */ }
}

function setMediaSession(video) {
  if (!("mediaSession" in navigator)) return;
  const element = $("player-video");
  navigator.mediaSession.metadata = new MediaMetadata({
    title: video.title,
    album: video.folder || "",
    artist: CONFIG.appName,
    // The poster if there is one (looks best on the lock screen), else the video picture.
    artwork: video.poster || video.thumbnail
      ? [{ src: Api.picture(video.poster || video.thumbnail), sizes: "512x512" }]
      : [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }],
  });
  const handlers = {
    play: () => element.play(),
    pause: () => element.pause(),
    seekbackward: (d) => (element.currentTime = Math.max(0, element.currentTime - (d.seekOffset || 10))),
    seekforward: (d) => (element.currentTime = Math.min(element.duration || Infinity, element.currentTime + (d.seekOffset || 10))),
    seekto: (d) => (element.currentTime = d.seekTime),
    // Next / previous on the lock screen: the next or previous video (or episode) in this gallery.
    nexttrack: () => { const v = neighbour(video, 1); if (v) Player.playNext(v); },
    previoustrack: () => {
      const v = neighbour(video, -1);
      if (element.currentTime > 5 || !v) element.currentTime = 0;
      else Player.playNext(v);
    },
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* not supported here */ }
  }
}

// The rows currently on screen (sample or real), used by the banner's Shuffle.
let currentRows = [];

$("app-name").textContent = CONFIG.appName;
// Fill in the icons marked data-icon="..." in index.html.
for (const el of document.querySelectorAll("[data-icon]")) el.innerHTML = icon(el.dataset.icon);
$("nav-logo").textContent = CONFIG.appName;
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
  // Pastel: saturation and lightness come from the theme (light or dark), see style.css.
  return `linear-gradient(135deg, hsl(${hue} var(--tile-s) var(--tile-l1)), hsl(${(hue + 50) % 360} var(--tile-s) var(--tile-l2)))`;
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
    .sort((a, b) => (Player.savedPosition(b)?.at || 0) - (Player.savedPosition(a)?.at || 0))
    .slice(0, 20);
}

// ---------- Instagram-style layout: tabs, folder circles, grids ----------

let currentView = "home";
let currentFolder = null; // null = all folders

// Little helpers for the labels under each video.
function formatDuration(seconds) {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}
function daysSince(date) {
  return date ? Math.floor((Date.now() - new Date(date).getTime()) / 86400000) : Infinity;
}
function addedText(date) {
  const days = daysSince(date);
  return days <= 0 ? "Added today" : days === 1 ? "Added yesterday" : `Added ${days} days ago`;
}
function minutesLeft(video) {
  const saved = Player.savedPosition(video);
  const total = saved?.duration || video.duration;
  return saved && total ? Math.max(1, Math.round((total - saved.seconds) / 60)) : null;
}

// A picture that loads smoothly: the first screenful loads first (eager, high priority),
// the rest only when you scroll near it (lazy). Saved pictures appear at once, without a fade.
let eagerLeft = 0;
function resetEager() {
  eagerLeft = 8;
}
function artImage(src) {
  const img = new Image();
  img.className = "art-img";
  img.alt = "";
  img.decoding = "async";
  if (eagerLeft > 0) {
    eagerLeft -= 1;
    img.loading = "eager";
    img.fetchPriority = "high";
  } else {
    img.loading = "lazy";
  }
  const started = performance.now();
  const show = () => img.classList.add("loaded", ...(performance.now() - started < 80 ? ["instant"] : []));
  img.addEventListener("load", show, { once: true });
  img.addEventListener("error", () => img.remove(), { once: true }); // keep the soft colour
  img.src = src;
  if (img.complete && img.naturalWidth) img.classList.add("loaded", "instant");
  return img;
}

// After the list loads, quietly save the first pictures of every gallery on the phone
// (the service worker keeps them), so opening any gallery is instant too.
function prefetchPictures(rows) {
  if (navigator.connection?.saveData) return;
  const urls = [];
  for (const row of rows) {
    if (row.cover) urls.push(row.cover);
    for (const video of row.videos.slice(0, 12)) {
      if (video.poster) urls.push(video.poster);
      if (video.thumbnail) urls.push(video.thumbnail);
    }
  }
  const queue = [...new Set(urls)].map((url) => Api.picture(url));
  const next = () => {
    const url = queue.shift();
    if (!url) return;
    const img = new Image();
    img.onload = img.onerror = next;
    img.src = url;
  };
  const start = () => { for (let i = 0; i < 4; i++) next(); }; // 4 at a time
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(start);
}

// The picture part of a video: thumbnail (or colours), progress bar and badges.
function renderArt(video, className) {
  const art = document.createElement("div");
  art.className = className;
  // Grid tiles show the poster if there is one; wide cards prefer the video's own picture.
  const picture = Api.picture(className === "cw-art" ? video.thumbnail || video.poster : video.poster || video.thumbnail);
  // The soft colour shows at once; the picture fades in on top when it arrives.
  art.style.background = gradientFor(video.title);
  if (picture) art.appendChild(artImage(picture));
  const progress = Player.progressOf(video);
  if (progress > 0.02 && progress < 0.95) {
    const bar = document.createElement("span");
    bar.className = "bar";
    const fill = document.createElement("i");
    fill.style.width = `${progress * 100}%`;
    bar.appendChild(fill);
    art.appendChild(bar);
  }
  return art;
}

// One video in a folder grid: 16:9 picture, title and a short line below.
function renderTile(video, row) {
  const tile = document.createElement("button");
  tile.className = "tile";
  if (video.id) tile.dataset.id = video.id;
  tile.setAttribute("aria-label", `Play ${video.title}`);
  const art = renderArt(video, "tile-art");
  const watched = Player.progressOf(video) >= 0.95;
  const fresh = daysSince(video.added) < 7;
  if (watched) {
    const badge = document.createElement("span");
    badge.className = "badge-watched";
    badge.innerHTML = icon("check");
    art.appendChild(badge);
  } else if (fresh) {
    const badge = document.createElement("span");
    badge.className = "badge-new";
    badge.textContent = "NEW";
    art.appendChild(badge);
  }
  if (needsVlc(video)) {
    const vlc = document.createElement("span");
    vlc.className = "badge-vlc";
    vlc.textContent = "VLC";
    vlc.title = "Plays in VLC on iPhone and iPad";
    art.appendChild(vlc);
  }
  if (video.duration) {
    const pill = document.createElement("span");
    pill.className = "badge-dur";
    pill.textContent = formatDuration(video.duration);
    art.appendChild(pill);
  }
  const label = document.createElement("span");
  label.className = "tile-title";
  label.textContent = video.title;
  const meta = document.createElement("span");
  meta.className = "tile-meta";
  meta.textContent = watched ? "Watched" : fresh ? addedText(video.added) : video.folder || row?.name || "";
  tile.append(art, label, meta);
  tile.addEventListener("click", () => Player.open(video, tile));
  return tile;
}

// Close any open ⋯ menu (only one is open at a time).
function closeMenus() {
  for (const menu of document.querySelectorAll(".cw-menu:not([hidden])")) {
    menu.hidden = true;
    menu.parentElement.querySelector(".cw-more")?.setAttribute("aria-expanded", "false");
  }
}
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".cw-menu, .cw-more")) closeMenus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenus();
});

// A wide Continue watching card with a ⋯ menu.
function renderContinueCard(video) {
  const card = document.createElement("div");
  card.className = "cw-card";

  const open = document.createElement("button");
  open.className = "cw-open";
  if (video.id) open.dataset.id = video.id;
  open.setAttribute("aria-label", `Resume ${video.title}`);
  const art = renderArt(video, "cw-art");
  const play = document.createElement("span");
  play.className = "cw-play";
  play.innerHTML = icon("play");
  art.appendChild(play);
  open.appendChild(art);
  open.addEventListener("click", () => Player.open(video, open, { resume: true })); // straight back in

  const info = document.createElement("div");
  info.className = "cw-info";
  const text = document.createElement("div");
  text.className = "cw-text";
  const title = document.createElement("b");
  title.textContent = video.title;
  const meta = document.createElement("small");
  const left = minutesLeft(video);
  meta.textContent = [video.folder, left ? `${left} min left` : ""].filter(Boolean).join(" · ");
  text.append(title, meta);

  const more = document.createElement("button");
  more.className = "cw-more";
  more.setAttribute("aria-label", `More options for ${video.title}`);
  more.setAttribute("aria-expanded", "false");
  more.innerHTML = icon("more");

  const menu = document.createElement("div");
  menu.className = "cw-menu";
  menu.hidden = true;
  const item = (label, action) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.addEventListener("click", () => {
      action();
      showRows(currentRows);
    });
    return button;
  };
  menu.append(
    item("Remove from Continue watching", () => {
      Progress.set(video, { ...(Progress.get(video) || {}), hidden: true });
      Progress.push({ force: true });
      showToast("Removed from Continue watching.");
    }),
    item("Mark as watched", () => {
      const saved = Player.savedPosition(video);
      const total = saved?.duration || video.duration || 1;
      Progress.set(video, { s: total, d: total, done: true });
      Progress.push({ force: true });
      showToast("Marked as watched.");
    })
  );
  more.addEventListener("click", () => {
    const opening = menu.hidden;
    closeMenus();
    menu.hidden = !opening;
    more.setAttribute("aria-expanded", String(opening));
  });

  info.append(text, more);
  card.append(open, info, menu);
  return card;
}

function renderGrid(videos, row) {
  const grid = document.createElement("div");
  // Posters are tall: if any video here has one, show the whole grid as tall covers.
  grid.className = videos.some((video) => video.poster) ? "grid grid-posters" : "grid";
  grid.append(...videos.map((video) => renderTile(video, row)));
  return grid;
}

// A gallery's cover, for its circle and the Galleries list: its "poster"/"cover" picture,
// else the first poster, else the first video picture.
function coverUrl(row) {
  return row.cover || row.videos.find((v) => v.poster)?.poster || row.videos.find((v) => v.thumbnail)?.thumbnail || null;
}
function coverOf(row) {
  const url = Api.picture(coverUrl(row));
  return url ? `url("${url}"), ${gradientFor(row.name)}` : gradientFor(row.name);
}

// Round folder buttons at the top, like stories. "All" first.
function renderStories(rows) {
  const items = [{ name: "All", value: null }, ...rows.map((row) => ({ name: row.name, value: row.name, row }))];
  $("stories").replaceChildren(
    ...items.map(({ name, value, row }) => {
      const button = document.createElement("button");
      button.className = "story";
      button.setAttribute("aria-pressed", String(currentFolder === value));
      const ring = document.createElement("span");
      ring.className = "story-ring";
      const pic = document.createElement("span");
      pic.className = "story-pic";
      if (row) {
        pic.style.background = coverOf(row);
        pic.style.backgroundSize = "cover";
        pic.style.backgroundPosition = "center";
      } else {
        pic.classList.add("story-all");
        pic.textContent = "All";
      }
      ring.appendChild(pic);
      const label = document.createElement("span");
      label.className = "story-name";
      label.textContent = name;
      button.append(ring, label);
      button.addEventListener("click", () => showFolder(value));
      return button;
    })
  );
}

function sectionHeading(text, { count, seeAll } = {}) {
  const heading = document.createElement("h2");
  heading.className = "section-title";
  const name = document.createElement("span");
  name.textContent = text;
  heading.appendChild(name);
  if (seeAll) {
    const link = document.createElement("button");
    link.className = "see-all";
    link.textContent = "See all";
    link.setAttribute("aria-label", `See all ${count} videos in ${text}`);
    link.addEventListener("click", seeAll);
    heading.appendChild(link);
  } else if (count !== undefined) {
    const small = document.createElement("small");
    small.textContent = `${count} video${count === 1 ? "" : "s"}`;
    heading.appendChild(small);
  }
  return heading;
}

const HOME_LIMIT = 6; // videos per folder on Home before "See all"

function showFolder(name) {
  currentFolder = name;
  drawHome();
  window.scrollTo({ top: 0 });
}

// Home: circles, Continue watching (sideways strip), then one grid per folder.
function drawHome() {
  resetEager();
  const rows = currentRows;
  renderStories(rows);
  $("stories").hidden = rows.length === 0;

  const started = currentFolder ? [] : continueWatching(rows);
  if (started.length) {
    const strip = document.createElement("div");
    strip.className = "cw-strip";
    strip.append(...started.map(renderContinueCard));
    $("continue").replaceChildren(sectionHeading("Continue watching"), strip);
  } else {
    $("continue").replaceChildren();
  }

  const shown = currentFolder ? rows.filter((row) => row.name === currentFolder) : rows;
  $("grids").replaceChildren(
    ...shown.map((row) => {
      const section = document.createElement("section");
      section.className = "grid-section";
      const limited = !currentFolder && row.videos.length > HOME_LIMIT;
      const videos = limited ? row.videos.slice(0, HOME_LIMIT) : row.videos;
      section.append(sectionHeading(row.name, { count: row.videos.length, seeAll: limited ? () => showFolder(row.name) : null }));
      if (!currentFolder || !row.videos.some((video) => video.season)) {
        section.append(renderGrid(videos, row));
        return section;
      }
      // Inside a gallery with season folders: one block per season, episodes in order.
      const groups = new Map();
      for (const video of row.videos) {
        const key = video.season || "";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(video);
      }
      for (const [season, list] of groups) {
        if (season) {
          const heading = sectionHeading(season, { count: list.length });
          heading.classList.add("season-title");
          section.append(heading);
        }
        section.append(renderGrid(list, row));
      }
      return section;
    })
  );
}

function drawFolders() {
  $("folder-list").replaceChildren(
    ...currentRows.map((row) => {
      const item = document.createElement("button");
      item.className = "folder-item";
      const pic = document.createElement("span");
      pic.className = "folder-pic";
      pic.style.background = coverOf(row);
      pic.style.backgroundSize = "cover";
      pic.style.backgroundPosition = "center";
      if (!coverUrl(row)) pic.textContent = iconFor(row.name);
      const text = document.createElement("span");
      text.className = "folder-text";
      const name = document.createElement("strong");
      name.textContent = row.name;
      const count = document.createElement("small");
      count.textContent = `${row.videos.length} video${row.videos.length === 1 ? "" : "s"}`;
      text.append(name, count);
      const chevron = document.createElement("span");
      chevron.className = "folder-chevron";
      chevron.textContent = "›";
      item.append(pic, text, chevron);
      item.addEventListener("click", () => {
        currentFolder = row.name;
        showView("home");
      });
      return item;
    })
  );
}

function drawSearch() {
  resetEager();
  const query = $("search").value.trim().toLowerCase();
  const seen = new Set();
  const matches = [];
  for (const row of currentRows) {
    for (const video of row.videos) {
      const key = video.id || video.title;
      if (seen.has(key) || !video.title.toLowerCase().includes(query)) continue;
      seen.add(key);
      matches.push([video, row]);
    }
  }
  $("search-results").replaceChildren(...matches.map(([video, row]) => renderTile(video, row)));
  $("empty").hidden = matches.length > 0;
}

function showView(view) {
  currentView = view;
  for (const tab of document.querySelectorAll(".nav-tab[data-view]")) {
    tab.classList.toggle("active", tab.dataset.view === view);
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  for (const name of ["home", "search", "folders"]) $(`view-${name}`).hidden = name !== view;
  if (view === "home") drawHome();
  if (view === "folders") drawFolders();
  if (view === "search") {
    drawSearch();
    $("search").focus();
  }
  window.scrollTo({ top: 0 });
}

// Phones: the menu slides in from the left.
function setMenu(open) {
  $("nav").classList.toggle("open", open);
  $("nav-backdrop").classList.toggle("open", open);
  $("menu-btn").setAttribute("aria-expanded", String(open));
  if (open) $("nav").querySelector(".nav-tab.active")?.focus();
}
$("menu-btn").addEventListener("click", () => setMenu(true));
$("nav-backdrop").addEventListener("click", () => setMenu(false));
for (const tab of document.querySelectorAll(".nav-tab")) tab.addEventListener("click", () => setMenu(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("nav").classList.contains("open")) setMenu(false);
});
// Swipe in from the left edge of the screen to open the menu.
{
  let edgeX = null, edgeY = 0;
  window.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    const free = $("player").hidden && $("pin").hidden && $("who").hidden;
    edgeX = free && e.touches.length === 1 && t.clientX < 28 ? t.clientX : null;
    edgeY = t.clientY;
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (edgeX === null) return;
    const t = e.touches[0];
    if (t.clientX - edgeX > 50 && Math.abs(t.clientY - edgeY) < 40) {
      edgeX = null;
      setMenu(true);
    }
  }, { passive: true });
}
// Swipe left on the open menu to close it.
{
  let startX = null;
  $("nav").addEventListener("touchstart", (e) => (startX = e.touches[0].clientX), { passive: true });
  $("nav").addEventListener("touchend", (e) => {
    if (startX !== null && startX - e.changedTouches[0].clientX > 50) setMenu(false);
    startX = null;
  });
}

for (const tab of document.querySelectorAll(".nav-tab[data-view]")) {
  tab.addEventListener("click", () => {
    // Tapping Home again shows all galleries, like going back to the top of a feed.
    if (tab.dataset.view === "home" && currentView === "home") currentFolder = null;
    showView(tab.dataset.view);
  });
}
$("search").addEventListener("input", drawSearch);

function showRows(rows) {
  currentRows = rows;
  for (const row of rows) for (const video of row.videos) video.folder = row.name;
  if (currentFolder && !rows.some((row) => row.name === currentFolder)) currentFolder = null;
  if (rows.length) $("hero").hidden = true;
  $("search").disabled = rows.length === 0;
  if (currentView === "home") drawHome();
  if (currentView === "folders") drawFolders();
  if (currentView === "search") drawSearch();
}

// Grey placeholder tiles while OneDrive is loading.
function showLoading() {
  $("stories").replaceChildren();
  $("continue").replaceChildren();
  const section = document.createElement("section");
  section.className = "grid-section";
  section.innerHTML = `<h2 class="section-title skeleton-text"></h2><div class="grid">${'<div class="tile skeleton"></div>'.repeat(9)}</div>`;
  $("grids").replaceChildren(section);
}

// ---------- Messages (loading, errors, empty) ----------

function setHero({ tag = "", title, text = "", buttons = [] }) {
  $("hero").hidden = false;
  $("hero-tag").textContent = tag;
  $("hero-title").textContent = title;
  $("hero-text").textContent = text;
  $("hero-buttons").replaceChildren(
    ...buttons.map(({ label, icon: iconName, style, onClick }) => {
      const button = document.createElement("button");
      button.className = `btn ${style}`;
      if (iconName) setButton(button, iconName, label);
      else button.textContent = label;
      button.addEventListener("click", onClick);
      return button;
    })
  );
}

// ---------- Video player ----------

const Player = {
  current: null,
  forceAt: null, // set by js/connect.js when another device sends a video here
  saveTimer: null,
  resumeAt: 0,      // where this video should (re)start, in seconds
  ready: false,     // true once it's really playing at that spot (before that, nothing is saved)
  startOver: false, // you chose "Start over", so a small position may replace a big one
  recoveries: 0,    // how many times this video was reloaded after an error

  // Where this profile stopped: { seconds, duration, at } (null if never, or removed).
  savedPosition(video) {
    const entry = Progress.get(video);
    if (!entry || entry.hidden || !(entry.d > 0)) return null;
    return { seconds: entry.done ? entry.d : entry.s, duration: entry.d, at: entry.at };
  },

  progressOf(video) {
    const saved = video.id && this.savedPosition(video);
    return saved ? saved.seconds / saved.duration : 0;
  },

  // resume: true = continue where you left off without asking (Continue watching cards).
  async open(video, opener, { resume = false } = {}) {
    if (opener) this.opener = opener;
    if (video.sample) {
      showToast("This is sample data. Your own videos appear once the helper is set up.");
      return;
    }
    const element = $("player-video");
    if (this.current && this.current !== video) element.pause(); // never let the old video keep playing
    this.current = video;
    $("player-title").textContent = video.title;
    $("cast-sheet").hidden = true;
    setTimeout(() => $("player-close").focus({ preventScroll: true }), 50);
    $("player").hidden = false;
    $("player-fallback").hidden = true;
    element.hidden = false;
    document.body.classList.add("no-scroll");

    // iPhone/iPad browsers can't play these at all, so offer VLC straight away.
    this.recoveries = 0;
    this.directLink = null;
    this.cancelUpNext();
    $("resume-choice").hidden = true;
    $("tap-play").hidden = true;
    if (needsVlc(video)) {
      Api.directUrl(video)
        .then((link) => this.showFallback(video, link))
        .finally(() => (this.forceAt = null))
        .catch((error) => this.showFallback(video, null, `Couldn't load this video: ${error.message}`));
      return;
    }
    // Sent here from another device (Devices): start at that device's spot, no question.
    if (this.forceAt != null) {
      const at = this.forceAt;
      this.forceAt = null;
      return this.start(video, at);
    }

    // Started before? Ask: resume or start over. (Tapping a button also counts as the
    // tap the iPhone needs before a video may play.)
    const progress = this.progressOf(video);
    if (progress > 0.02 && progress < 0.95) {
      const saved = this.savedPosition(video);
      if (resume) return this.start(video, saved.seconds);
      element.removeAttribute("src");
      element.hidden = true;
      setButton($("resume-from"), "play", `Resume from ${formatDuration(saved.seconds)}`);
      setPanelArt($("resume-art"), video);
      $("resume-title").textContent = video.title;
      $("resume-from").onclick = () => this.start(video, saved.seconds);
      $("start-over").onclick = () => this.start(video, 0, { startOver: true });
      $("resume-choice").hidden = false;
      setTimeout(() => $("resume-from").focus({ preventScroll: true }), 60);
      return;
    }
    return this.start(video, 0);
  },

  // Load the video and play it from "startAt" seconds.
  async start(video, startAt, { startOver = false } = {}) {
    if (this.current !== video) return;
    const element = $("player-video");
    $("resume-choice").hidden = true;
    element.hidden = false;
    this.resumeAt = startAt;
    this.startOver = startAt === 0 && startOver;
    this.ready = false;
    // Also used after an error: the reloaded video jumps back to resumeAt.
    element.onloadedmetadata = () => {
      if (this.resumeAt > 0 && this.resumeAt < element.duration - 10) element.currentTime = this.resumeAt;
    };
    setMediaSession(video);
    // Phones: play full screen. On iPhone, a video without "playsinline" opens in the
    // built-in full-screen player by itself when play() starts (calling
    // webkitEnterFullscreen before the video has loaded throws an error on iOS).
    const phone = window.matchMedia("(max-width: 600px), (max-height: 500px)").matches;
    element.playsInline = !(phone && IS_IOS);
    element.src = Api.streamUrl(video);
    if (phone && !IS_IOS) element.requestFullscreen?.().catch(() => {}); // Android

    // The position is saved every 5 seconds while playing, and on pause/seek/leaving
    // (see the listeners below the player).
    clearInterval(this.saveTimer);
    this.play(video);
  },

  // Start playing. If the browser wants a tap first (iPhone after "Up next"),
  // show a big "Tap to play" button instead of silently sitting there.
  async play(video) {
    const element = $("player-video");
    try {
      await element.play();
    } catch (error) {
      if (this.current !== video) return;
      if (error.name === "NotAllowedError") {
        $("tap-play").hidden = false;
        $("tap-play").focus({ preventScroll: true });
        return;
      }
      // Loading problems are handled by the video's "error" event.
      if (!["NotSupportedError", "AbortError"].includes(error.name)) {
        console.error(error);
        showToast("Couldn't play this video. Check your connection and try again.");
      }
    }
  },

  // The video failed to load or stopped (for example OneDrive's link expired after a
  // long pause, or the network dropped). Reload it with a fresh direct OneDrive link and
  // continue from the same spot, up to 2 times. If it still fails, find out why: a
  // problem getting the file, or a format this browser can't play.
  async handleError(video) {
    if (this.current !== video) return;
    const element = $("player-video");
    const code = element.error?.code;
    // A format problem won't get better by trying again.
    const formatProblem = this.recoveries > 0 && (code === 3 || code === 4);
    if (this.recoveries >= 2 || formatProblem) return this.showFallback(video, this.directLink);

    // Remember where we were before the video element forgets it.
    if (this.ready && element.currentTime > 1) this.resumeAt = element.currentTime;
    this.ready = false;
    this.recoveries += 1;
    let link;
    try {
      link = await Api.directUrl(video);
    } catch (error) {
      console.error(error);
      if (this.current !== video) return;
      if (error.status === 401) return pinLost();
      const reason = error instanceof TypeError ? "Couldn't reach the helper. Check your connection." : error.message;
      return this.showFallback(video, null, `Couldn't load this video: ${reason}`);
    }
    if (this.current !== video) return;
    this.directLink = link;
    element.src = link; // onloadedmetadata jumps back to resumeAt
    this.play(video);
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
      setButton(vlc, "play", "Open in VLC");
    } else {
      vlc.href = "#";
      setButton(vlc, "refresh", "Try again");
      vlc.onclick = (event) => {
        event.preventDefault();
        this.open(video);
      };
    }
    $("player-fallback").hidden = false;
  },

  // A video finished: offer the next one in the same folder, or go back to the list.
  finished() {
    this.save();
    const video = this.current;
    const row = currentRows.find((r) => r.name === video?.folder);
    const index = row ? row.videos.findIndex((v) => v.id === video.id) : -1;
    const next = index >= 0 ? row.videos[index + 1] : null;
    if (!next) return this.close();

    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    $("player-video").hidden = true;
    $("upnext-title").textContent = next.title;
    setPanelArt($("upnext-art"), next);
    $("upnext").hidden = false;
    let seconds = 5;
    const tick = () => {
      $("upnext-count").textContent = `Starting in ${seconds}…`;
      $("upnext-play").style.setProperty("--fill", `${((5 - seconds) / 5) * 100}%`);
    };
    tick();
    this.upNext = setInterval(() => {
      seconds -= 1;
      if (seconds > 0) return tick();
      this.playNext(next);
    }, 1000);
    $("upnext-play").onclick = () => this.playNext(next);
    $("upnext-cancel").onclick = () => this.close();
    setTimeout(() => $("upnext-play").focus({ preventScroll: true }), 60);
  },

  // Up next and the lock screen's next/previous: no Resume/Start over question (nobody may be
  // there to tap it); a started video simply continues where you left it.
  playNext(next) {
    this.cancelUpNext();
    this.open(next, null, { resume: true });
  },

  cancelUpNext() {
    $("upnext-play").style.removeProperty("--fill");
    clearInterval(this.upNext);
    this.upNext = null;
    $("upnext").hidden = true;
  },

  save() {
    const element = $("player-video");
    // Only save once the video really plays at the right spot, so a reload after an
    // error (which starts at 0 for a moment) can't wipe your place.
    if (!this.current || !this.ready || !(element.duration > 0)) return;
    const saved = this.savedPosition(this.current);
    if (saved && saved.seconds > 30 && element.currentTime < 5 && !this.startOver) return;
    const done = element.currentTime >= element.duration - 1;
    Progress.set(this.current, { s: element.currentTime, d: element.duration, ...(done ? { done: true } : {}) });
    Progress.push(); // sends at most every 2 minutes while playing
  },

  close() {
    this.cancelUpNext();
    $("resume-choice").hidden = true;
    // Leave full screen first, so the screen underneath (e.g. the PIN box) can be tapped.
    const video = $("player-video");
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
    this.save();
    Progress.push({ force: true });
    clearInterval(this.saveTimer);
    $("tap-play").hidden = true;
    const element = $("player-video");
    element.pause();
    element.removeAttribute("src");
    element.load(); // stops the download
    $("player").hidden = true;
    document.body.classList.remove("no-scroll");
    this.current = null;
    $("cast-sheet").hidden = true;
    // Refresh progress bars, Continue watching and the banner (unless showing sample data).
    if (currentRows.length) showRows(currentRows);
    // Put the keyboard focus back on the video you opened. The list was just
    // redrawn, so find that video again by its id.
    const id = this.opener?.dataset.id;
    const target = this.opener?.isConnected ? this.opener
      : id && [...document.querySelectorAll(".tile[data-id], .cw-open[data-id]")].find((el) => el.dataset.id === id && el.offsetParent);
    target?.focus({ preventScroll: true });
  },
};

// Leaving full screen on a phone takes you back to the list.
// (not while "Up next" is counting down after a video finished)
$("player-video").addEventListener("webkitendfullscreen", () => {
  if (!Player.upNext && !$("player-video").ended) Player.close();
}); // iPhone
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && Player.current && !Player.upNext && !$("player-video").ended && window.matchMedia("(max-width: 600px)").matches) Player.close();
});
// Finished a video: save it as watched and go back to the list.
$("player-video").addEventListener("ended", () => {
  clearInterval(Player.saveTimer);
  Player.finished();
});

// Saving your place: every 5 seconds while playing, and whenever you pause, jump,
// switch apps or close the page. Nothing runs while paused.
{
  const element = $("player-video");
  // "Ready" = playing at (or near) the spot it should start from.
  element.addEventListener("timeupdate", () => {
    if (Player.ready || !Player.current || element.paused) return;
    const target = Player.resumeAt;
    const s = element.seekable;
    const canJump = s.length > 0 && s.end(s.length - 1) >= target;
    // Ready when it plays near the spot, or when that spot can't be reached at all
    // (save() still won't replace a big position with a tiny one).
    if (target <= 0 || target >= element.duration - 10 || Math.abs(element.currentTime - target) < 5 || (!canJump && (s.length > 0 || element.currentTime > 10))) {
      Player.ready = true;
      Player.recoveries = 0; // playing fine again: allow fresh recoveries later in a long film
    }
  });
  element.addEventListener("playing", () => {
    $("tap-play").hidden = true;
    clearInterval(Player.saveTimer);
    Player.saveTimer = setInterval(() => Player.save(), 5000);
  });
  element.addEventListener("pause", () => {
    clearInterval(Player.saveTimer);
    Player.save();
    Progress.push({ force: true }); // paused: share your place with your other devices now
  });
  element.addEventListener("seeked", () => Player.save());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") Player.save();
  });
  window.addEventListener("pagehide", () => Player.save());
  $("tap-play").addEventListener("click", () => {
    $("tap-play").hidden = true;
    if (Player.current) Player.play(Player.current);
  });
}

$("player-close").addEventListener("click", () => Player.close());

// ---------- Cast to the TV ----------
// iPhone/iPad: Safari can't talk to Chromecast, so we offer VLC (which can cast) and AirPlay.
// Chrome on a computer: its own Cast picker works with Chromecast directly.
// Rows for a bottom sheet. Each item: { id, icon, label, hint, href?, onClick?, busy?, hidden? }.
// Adding an option later = one more item in the list.
function sheetItems(container, items) {
  container.replaceChildren(
    ...items.filter((item) => !item.hidden).map((item) => {
      const row = document.createElement(item.href !== undefined ? "a" : "button");
      row.className = "sheet-item";
      if (item.id) row.id = item.id;
      if (row.tagName === "BUTTON") row.type = "button";
      if (item.href) row.href = item.href;
      if (item.busy) row.setAttribute("aria-disabled", "true");
      if (item.onClick) row.addEventListener("click", item.onClick);
      const pic = document.createElement("span");
      pic.className = "sheet-icon";
      pic.innerHTML = icon(item.icon);
      const text = document.createElement("span");
      text.className = "sheet-text";
      const label = document.createElement("b");
      label.textContent = item.label;
      const hint = document.createElement("small");
      hint.textContent = item.hint || "";
      text.append(label, hint);
      const go = document.createElement("span");
      go.className = "sheet-go";
      go.innerHTML = item.busy ? '<i class="sheet-spin"></i>' : icon("chevron");
      row.append(pic, text, go);
      return row;
    })
  );
}

let lastCast = null;
// Redraw the Play on TV sheet (for example when a device joins or leaves).
function drawCastSheetIfOpen() {
  if (!$("cast-sheet").hidden && lastCast) sheetItems($("cast-list"), castOptions(...lastCast));
}
// Your other open devices (see js/connect.js): send the video there, at the same spot.
function deviceOptions(element) {
  const video = Player.current;
  if (typeof Connect === "undefined" || !video) return [];
  return Connect.devices
    .filter((d) => d.id !== Connect.me)
    .map((device) => ({
      icon: "devices",
      label: `Play on ${device.name}`,
      hint: "Your other device with the app open",
      onClick: () => {
        Connect.command(device.id, "open", { videoId: video.id, drive: video.driveId, position: element.currentTime || 0 });
        element.pause();
        $("cast-sheet").hidden = true;
        showToast(`Sent to ${device.name}.`);
      },
    }));
}
function castOptions(element, options = {}) {
  lastCast = [element, options];
  const { link = null, busy = false, error = "", retry = null } = options;
  return [
    ...deviceOptions(element),
    {
      id: "cast-vlc",
      icon: "cast",
      label: "Chromecast",
      hint: error ? `${error} Tap to try again.` : busy ? "Getting the link…" : "Opens in VLC, then tap its cast button",
      // After a failure the row is a button that tries again.
      href: error ? undefined : link ? `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(link)}` : "",
      onClick: error ? retry : undefined,
      busy,
    },
    {
      id: "cast-airplay",
      icon: "airplay",
      label: "AirPlay",
      hint: "Apple TV and AirPlay TVs",
      onClick: () => element.webkitShowPlaybackTargetPicker?.(),
      hidden: !element.webkitShowPlaybackTargetPicker,
    },
  ];
}

$("player-cast").addEventListener("click", async () => {
  const element = $("player-video");
  const video = Player.current;
  if (!video) return;
  if (!IS_IOS && element.remote?.prompt) {
    try {
      await element.remote.prompt();
      return;
    } catch (error) {
      if (error.name === "NotAllowedError") return; // you closed the picker
      // Not supported here: fall through to the options below.
    }
  }
  const sheet = $("cast-sheet");
  sheet.hidden = !sheet.hidden;
  if (sheet.hidden) return;
  const list = $("cast-list");
  const load = async () => {
    sheetItems(list, castOptions(element, { busy: true }));
    try {
      const link = await Api.directUrl(video);
      if (sheet.hidden || Player.current !== video) return;
      sheetItems(list, castOptions(element, { link }));
      element.pause();
    } catch (error) {
      if (sheet.hidden || Player.current !== video) return;
      sheetItems(list, castOptions(element, { error: `Couldn't get the link: ${error.message}.`, retry: load }));
    }
  };
  load();
});
$("cast-close").addEventListener("click", () => ($("cast-sheet").hidden = true));
$("player-video").addEventListener("error", () => {
  if (Player.current && $("player-video").getAttribute("src")) Player.handleError(Player.current);
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || $("player").hidden) return;
  if (!$("cast-sheet").hidden) $("cast-sheet").hidden = true; // close the sheet first
  else Player.close();
});

// ---------- Start-up ----------

function showRetry(tag, title, text) {
  showRows([]);
  setHero({
    tag,
    title,
    text,
    buttons: [{ label: "Try again", icon: "refresh", style: "btn-ghost", onClick: () => location.reload() }],
  });
}

// ---------- PIN screen ----------

// The pass stopped working (expired, or the PIN was changed): close the player,
// ask for the PIN again and reload the list. The one place that handles this.
async function pinLost() {
  if (Player.current) Player.close();
  Api.forget();
  localStorage.removeItem("library");
  await askForPin("Please enter the PIN again.");
  return start();
}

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
        const network = error instanceof TypeError;
        $("pin-error").textContent = network ? "Couldn't reach the helper. Check your connection and try again." : error.message;
        if (!network) input.value = ""; // only clear a wrong PIN
        input.focus();
      } finally {
        button.disabled = false;
      }
    };
  });
}

// ---------- "Who's watching?" ----------

function avatar(profile, className = "avatar") {
  const element = document.createElement("span");
  element.className = className;
  element.style.background = gradientFor(profile.id + profile.name);
  element.textContent = (profile.name || "?").trim().charAt(0).toUpperCase();
  element.setAttribute("aria-hidden", "true");
  return element;
}

function updateProfileButtons() {
  const current = Progress.profiles.find((p) => p.id === Progress.profile);
  for (const id of ["profile-btn", "nav-profile"]) {
    const button = $(id);
    button.hidden = Progress.profiles.length < 2 || !current;
    if (!current) continue;
    button.querySelector(".avatar-slot").replaceChildren(avatar(current, "avatar avatar-small"));
    button.setAttribute("aria-label", `Watching as ${current.name}. Switch profile`);
    button.title = `Watching as ${current.name}`;
  }
}

function nameInput(id, value = "") {
  const input = document.createElement("input");
  input.className = "who-input";
  input.maxLength = 20;
  input.value = value;
  input.placeholder = "Name";
  input.dataset.id = id;
  input.setAttribute("aria-label", "Name");
  return input;
}

// Show the picker and wait for a choice. canClose = there's already a profile.
function chooseProfile({ canClose = false } = {}) {
  return new Promise((resolve) => {
    const list = $("who-list");
    let editing = false;
    const finish = (id) => {
      $("who").hidden = true;
      document.removeEventListener("keydown", onKey);
      resolve(id);
    };
    const onKey = (event) => {
      if (event.key === "Escape" && canClose && !editing) finish(null);
    };
    document.addEventListener("keydown", onKey);
    $("who-close").hidden = !canClose;
    $("who-close").onclick = () => finish(null);

    const draw = () => {
      list.replaceChildren();
      list.classList.toggle("editing", editing);
      $("who-error").textContent = "";
      $("who-heading").textContent = editing ? "Edit names" : "Who's watching?";
      $("who-edit").textContent = editing ? "Save" : "Edit names";
      $("who-add").hidden = !editing || Progress.profiles.length >= 6;
      if (editing) {
        for (const profile of Progress.profiles) list.append(nameInput(profile.id, profile.name));
        return;
      }
      for (const profile of Progress.profiles) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "who-item";
        if (profile.id === Progress.profile) button.setAttribute("aria-current", "true");
        const name = document.createElement("span");
        name.className = "who-name";
        name.textContent = profile.name;
        button.append(avatar(profile, "avatar avatar-big"), name);
        button.addEventListener("click", () => finish(profile.id));
        list.append(button);
      }
    };

    $("who-add").onclick = () => {
      const used = new Set([...list.querySelectorAll("input")].map((i) => i.dataset.id));
      const id = ["p1", "p2", "p3", "p4", "p5", "p6"].find((x) => !used.has(x));
      if (!id) return;
      const input = nameInput(id);
      list.append(input);
      input.focus();
      if (used.size + 1 >= 6) $("who-add").hidden = true;
    };

    $("who-edit").onclick = async () => {
      if (!editing) {
        editing = true;
        return draw();
      }
      let profiles = [...list.querySelectorAll("input")]
        .map((input) => ({ id: input.dataset.id, name: input.value.trim() }));
      // A new empty box is just skipped; an existing name can't be emptied.
      const known = new Set(Progress.profiles.map((p) => p.id));
      if (profiles.some((p) => !p.name && known.has(p.id))) {
        $("who-error").textContent = "Names can't be empty.";
        return;
      }
      profiles = profiles.filter((p) => p.name);
      $("who-edit").disabled = true;
      try {
        Progress.profiles = (await Api.saveProfiles(profiles)).profiles;
        localStorage.setItem("profiles", JSON.stringify(Progress.profiles));
        editing = false;
        draw();
        updateProfileButtons();
      } catch (error) {
        $("who-error").textContent = error instanceof TypeError ? "Couldn't reach the helper. Try again." : error.message;
      } finally {
        $("who-edit").disabled = false;
      }
    };

    draw();
    $("who").hidden = false;
    list.querySelector("button")?.focus();
  });
}

// Make sure a profile is picked (asks only when there are two or more).
async function ensureProfile() {
  // Already picked on this device: open at once, and check the names in the background.
  const cached = JSON.parse(localStorage.getItem("profiles") || "null") || [];
  if (cached.some((p) => p.id === Progress.profile)) {
    Progress.profiles = cached;
    updateProfileButtons();
    Progress.loadProfiles().then(updateProfileButtons, (error) => error.status === 401 && pinLost());
    return;
  }
  await Progress.loadProfiles();
  if (!Progress.profiles.some((p) => p.id === Progress.profile)) {
    const id = Progress.profiles.length >= 2 ? await chooseProfile() : Progress.profiles[0]?.id || "p1";
    localStorage.setItem("profile", id);
  }
  updateProfileButtons();
}

function redrawProgress() {
  if (currentRows.length) showRows(currentRows);
}

async function switchProfile() {
  const id = await chooseProfile({ canClose: true });
  if (!id || id === Progress.profile) return;
  await Progress.push({ force: true }); // finish sending the old profile's changes
  localStorage.setItem("profile", id);
  updateProfileButtons();
  redrawProgress();
  if (await Progress.pull({ force: true })) redrawProgress();
  showToast(`Watching as ${Progress.profileName()}.`);
}
$("profile-btn").addEventListener("click", switchProfile);
$("nav-profile").addEventListener("click", switchProfile);

// Back in the app: pick up places saved on your other devices.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || Player.current) return;
  if (await Progress.pull()) redrawProgress();
});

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
    // Videos lying directly in Media: call them "Other videos" and show them last.
    const loose = data.rows.filter((row) => row.name === data.folder);
    const rest = data.rows.filter((row) => row.name !== data.folder);
    showRows([...rest, ...loose.map((row) => ({ ...row, name: "Other videos" }))]);
    if (data.partial) showToast("Some season folders weren't read (too many folders). Move a few up a level.");
    prefetchPictures(data.rows);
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
    return;
  }

  if (!Api.pass) await askForPin();
  try {
    await ensureProfile();
  } catch (error) {
    if (error.status === 401) return pinLost();
  }

  if (typeof Connect !== "undefined") Connect.start(); // Devices (optional, see js/connect.js)
  const cached = cachedLibrary();
  if (cached?.rows) Progress.migrate(cached.rows);
  // Places saved on your other devices (in the background; redraw if anything changed).
  Progress.pull({ force: true }).then((changed) => changed && redrawProgress());
  if (cached) {
    showLibrary(cached);
  } else {
    setHero({ tag: "Loading", title: "Getting your videos…", text: "Reading your OneDrive." });
    showLoading();
  }

  try {
    const { data, changed } = await refreshLibrary();
    if (data.rows) Progress.migrate(data.rows);
    // Only redraw if something changed (and you're not in the middle of a search).
    if (!cached || (changed && !$("search").value)) showLibrary(data, { refreshHero: !cached });
  } catch (error) {
    console.error(error);
    if (error.status === 401) return pinLost(); // pass expired or the PIN was changed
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
async function refreshNow(button) {
  if (!Api.isConfigured() || !Api.pass) return;
  button.classList.add("spinning");
  try {
    const { data, changed } = await refreshLibrary();
    if (changed) showLibrary(data, { refreshHero: false });
    showToast(changed ? "Updated with your latest videos." : "Everything is up to date.");
  } catch (error) {
    if (error.status === 401) pinLost();
    else showToast(updateProblem(error));
  } finally {
    button.classList.remove("spinning");
  }
}
// Pull to refresh: at the very top of the page, pull down and let go.
{
  const ptr = $("ptr");
  let startY = null, pull = 0;
  const reset = () => {
    ptr.style.transform = "";
    ptr.style.opacity = "";
    ptr.classList.remove("ready");
  };
  window.addEventListener("touchstart", (e) => {
    const blocked = !$("player").hidden || !$("pin").hidden || !$("who").hidden || $("nav").classList.contains("open");
    startY = window.scrollY <= 0 && !blocked && e.touches.length === 1 ? e.touches[0].clientY : null;
    pull = 0;
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (startY === null || ptr.classList.contains("spinning")) return;
    pull = Math.max(0, e.touches[0].clientY - startY);
    if (window.scrollY > 0) pull = 0;
    const shown = Math.min(pull, 110) * 0.6;
    ptr.style.transform = `translate(-50%, ${shown}px) rotate(${pull * 2}deg)`;
    ptr.style.opacity = String(Math.min(1, pull / 70));
    ptr.classList.toggle("ready", pull > 80);
  }, { passive: true });
  window.addEventListener("touchend", async () => {
    if (startY === null) return;
    startY = null;
    if (pull > 80 && !ptr.classList.contains("spinning")) {
      ptr.style.transform = "translate(-50%, 40px)";
      ptr.style.opacity = "1";
      await refreshNow(ptr);
    }
    reset();
  });
}
$("nav-refresh").addEventListener("click", () => refreshNow($("nav-refresh")));

start();

// Register the service worker (sw.js) so the app can be installed and opens fast.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((error) => console.warn("Service worker:", error));
}

// Lock screen and AirPlay: progress, play/pause state, and the AirPlay button in the player.
{
  const element = $("player-video");
  element.addEventListener("timeupdate", () => updatePosition());
  for (const name of ["seeked", "ratechange", "loadedmetadata"]) element.addEventListener(name, () => updatePosition(true));
  element.addEventListener("play", () => navigator.mediaSession && (navigator.mediaSession.playbackState = "playing"));
  element.addEventListener("pause", () => navigator.mediaSession && (navigator.mediaSession.playbackState = "paused"));
  // AirPlay (iPhone, iPad, Mac Safari): the button shows only when an Apple TV or AirPlay TV is around.
  if (window.WebKitPlaybackTargetAvailabilityEvent) {
    element.addEventListener("webkitplaybacktargetavailabilitychanged", (event) => {
      $("player-airplay").hidden = event.availability !== "available";
    });
    $("player-airplay").addEventListener("click", () => element.webkitShowPlaybackTargetPicker());
    // While it plays on the TV, the phone shows a calm "Playing on your TV" screen.
    element.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", () => {
      $("on-tv").hidden = !element.webkitCurrentPlaybackTargetIsWireless;
    });
  }
}
