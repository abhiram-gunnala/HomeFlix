// The screen: banner, rows of cards, search and the video player.
// Data comes from OneDrive (graph.js) once you're signed in (auth.js).
// Until the client ID is set in config.js, it shows sample data so you can see the layout.

const SAMPLE_ROWS = [
  { name: "Movies",      videos: ["The Long Road", "Monsoon Nights", "City of Lights", "Old Friends", "The Last Train"] },
  { name: "Home Videos", videos: ["Beach trip", "Birthday party", "New Year 2026", "Copenhagen walk"] },
  { name: "Courses",     videos: ["Lesson 1: Basics", "Lesson 2: Layout", "Lesson 3: JavaScript"] },
].map((row) => ({ ...row, videos: row.videos.map((title) => ({ title, sample: true })) }));

// Shortcut so we don't type document.getElementById everywhere.
const $ = (id) => document.getElementById(id);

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
    art.style.backgroundImage = `url("${video.thumbnail}")`;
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

function showRows(rows) {
  currentRows = rows;
  $("rows").replaceChildren(...rows.map(renderRow));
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

function featureRandom() {
  if (currentRows.length === 0) return;
  const row = currentRows[Math.floor(Math.random() * currentRows.length)];
  const video = row.videos[Math.floor(Math.random() * row.videos.length)];
  setHero({
    tag: `${iconFor(row.name)} ${row.name}`,
    title: video.title,
    text: "Your own videos, from OneDrive, on every screen at home.",
    buttons: [
      { label: "▶ Play", style: "btn-play", onClick: () => Player.open(video) },
      { label: "⇅ Shuffle", style: "btn-ghost", onClick: featureRandom },
    ],
  });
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

  // Where you stopped, saved in this browser: { seconds, duration }.
  savedPosition(video) {
    return JSON.parse(localStorage.getItem(`pos:${video.id}`) || "null");
  },

  progressOf(video) {
    const saved = video.id && this.savedPosition(video);
    return saved ? saved.seconds / saved.duration : 0;
  },

  async open(video) {
    if (video.sample) {
      showToast("This is sample data. Sign in to play your own videos.");
      return;
    }
    const element = $("player-video");
    this.current = video;
    $("player-title").textContent = video.title;
    $("player").hidden = false;
    document.body.classList.add("no-scroll");

    try {
      element.src = await getStreamUrl(video);
      // Continue where you left off (unless you were at the very end).
      const saved = this.savedPosition(video);
      if (saved && saved.seconds < saved.duration - 10) element.currentTime = saved.seconds;
      await element.play();
    } catch (error) {
      // NotAllowedError = the browser wants a tap before playing. The controls are there for that.
      if (error.name !== "NotAllowedError") {
        console.error(error);
        showToast("Couldn't play this video. Check your connection and try again.");
      }
    }

    // Save the position every 5 seconds while it plays.
    clearInterval(this.saveTimer);
    this.saveTimer = setInterval(() => this.save(), 5000);
  },

  save() {
    const element = $("player-video");
    if (!this.current || !element.duration) return;
    localStorage.setItem(
      `pos:${this.current.id}`,
      JSON.stringify({ seconds: element.currentTime, duration: element.duration })
    );
  },

  close() {
    this.save();
    clearInterval(this.saveTimer);
    const element = $("player-video");
    element.pause();
    element.removeAttribute("src");
    element.load(); // stops the download
    $("player").hidden = true;
    document.body.classList.remove("no-scroll");
    this.current = null;
    if (currentRows.length) showRows(currentRows); // refresh the progress bars
  },
};

$("player-close").addEventListener("click", () => Player.close());
$("player-video").addEventListener("error", () => {
  if (Player.current) showToast("This video format can't play in the browser. MP4 works best.");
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

async function start() {
  const signInButton = $("sign-in");

  // No client ID yet: show the sample layout.
  if (!Auth.isConfigured()) {
    showRows(SAMPLE_ROWS);
    featureRandom();
    signInButton.title = "Add your client ID in js/config.js first";
    return;
  }

  let account = null;
  let signInError = null;
  try {
    account = await Auth.start();

// Register the service worker (sw.js) so the app can be installed and opens fast.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((error) => console.warn("Service worker:", error));
}
  } catch (error) {
    // Show Microsoft's real error on screen, so it can be read on a phone (no F12 there).
    console.error(error);
    signInError = error;
  }

  signInButton.disabled = false;

  if (!account) {
    signInButton.textContent = "Sign in";
    signInButton.onclick = () => Auth.signIn();
    $("search").disabled = true;
    setHero({
      tag: signInError ? "Sign-in failed" : "Welcome",
      title: CONFIG.appName,
      text: signInError
        ? `${signInError.errorCode || signInError.name}: ${signInError.errorMessage || signInError.message}`.slice(0, 400)
        : "Sign in with your Microsoft account to watch the videos in your OneDrive.",
      buttons: [{ label: "Sign in with Microsoft", style: "btn-play", onClick: () => Auth.signIn() }],
    });
    return;
  }

  // Signed in: show the first name on the button, which now signs out.
  signInButton.textContent = `Sign out (${(account.name || "me").split(" ")[0]})`;
  signInButton.onclick = () => Auth.signOut();

  setHero({ tag: "Loading", title: "Getting your videos…", text: "Reading your OneDrive." });
  showLoading();

  try {
    const rows = await loadLibrary();
    if (rows === null) {
      showRetry(
        "Folder not found",
        `No "${CONFIG.mediaFolder}" folder`,
        `Create a folder called "${CONFIG.mediaFolder}" at the top of your OneDrive, with subfolders like Movies. ` +
          `If it was shared with you, open it in OneDrive and choose "Add shortcut to My files".`
      );
    } else if (rows.length === 0) {
      showRetry(
        "Almost there",
        "No videos yet",
        `Add subfolders with videos inside "${CONFIG.mediaFolder}" and they'll show up here as rows.`
      );
    } else {
      showRows(rows);
      featureRandom();
    }
  } catch (error) {
    console.error(error);
    showRetry("Something went wrong", "Couldn't load your videos", "Check your internet connection and try again.");
  }
}

start();

// Register the service worker (sw.js) so the app can be installed and opens fast.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((error) => console.warn("Service worker:", error));
}
