// Shows the layout with made-up data.
// Later steps replace SAMPLE_ROWS with the real folders and videos from OneDrive.

const SAMPLE_ROWS = [
  { name: "Movies",      icon: "🎬", videos: ["The Long Road", "Monsoon Nights", "City of Lights", "Old Friends", "The Last Train", "Summer in Goa"] },
  { name: "Home Videos", icon: "🏠", videos: ["Beach trip", "Birthday party", "New Year 2026", "Copenhagen walk", "Diwali at home"] },
  { name: "Courses",     icon: "🎓", videos: ["Lesson 1: Basics", "Lesson 2: Layout", "Lesson 3: JavaScript", "Lesson 4: APIs"] },
];

// Shortcut so we don't type document.getElementById everywhere.
const $ = (id) => document.getElementById(id);

// Put the app name in the header and the browser tab.
$("app-name").textContent = CONFIG.appName;
document.title = CONFIG.appName;

// Turns any text into a number, so each title always gets the same colour.
function hashText(text) {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash;
}

// A two-colour gradient picked from the title. Stands in for a real thumbnail.
function gradientFor(title) {
  const hue = hashText(title) % 360;
  return `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${(hue + 50) % 360} 70% 25%))`;
}

// Pop up a short message at the bottom for 2.5 seconds.
let toastTimer;
function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}

function play(title) {
  showToast(`"${title}" will play here once the player is built.`);
}

// Build one card. textContent (not innerHTML) so a file name can never inject HTML.
function renderCard(title, row) {
  const card = document.createElement("button");
  card.className = "card";
  card.dataset.title = title.toLowerCase(); // used by search
  card.setAttribute("aria-label", `Play ${title}`);

  const art = document.createElement("div");
  art.className = "card-art";
  art.style.background = gradientFor(title);

  const icon = document.createElement("span");
  icon.className = "card-icon";
  icon.textContent = row.icon;

  const playIcon = document.createElement("span");
  playIcon.className = "card-play";
  playIcon.textContent = "▶";

  art.append(icon, playIcon);

  const label = document.createElement("span");
  label.className = "card-title";
  label.textContent = title;

  card.append(art, label);
  card.addEventListener("click", () => play(title));
  return card;
}

// Build one row: heading, a strip of cards, and left/right arrows.
function renderRow(row) {
  const section = document.createElement("section");
  section.className = "row";

  const heading = document.createElement("h2");
  heading.innerHTML = `<span></span> <small></small>`;
  heading.querySelector("span").textContent = `${row.icon} ${row.name}`;
  heading.querySelector("small").textContent = `${row.videos.length} videos`;

  const wrap = document.createElement("div");
  wrap.className = "strip-wrap";

  const strip = document.createElement("div");
  strip.className = "strip";
  for (const title of row.videos) strip.appendChild(renderCard(title, row));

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

  wrap.prepend(strip);
  section.append(heading, wrap);
  return section;
}

// Fill the banner with one video. Shuffle picks a random one.
function feature(row, title) {
  $("hero-tag").textContent = `${row.icon} ${row.name}`;
  $("hero-title").textContent = title;
  $("hero").style.setProperty("--hero-bg", gradientFor(title));
  $("hero-play").onclick = () => play(title);
}

function featureRandom() {
  const row = SAMPLE_ROWS[Math.floor(Math.random() * SAMPLE_ROWS.length)];
  const title = row.videos[Math.floor(Math.random() * row.videos.length)];
  feature(row, title);
}

// Search: hide cards (and whole rows) that don't match what you type.
$("search").addEventListener("input", (event) => {
  const query = event.target.value.trim().toLowerCase();
  let anyVisible = false;
  for (const section of document.querySelectorAll(".row")) {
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

// Draw everything.
for (const row of SAMPLE_ROWS) $("rows").appendChild(renderRow(row));
$("hero-shuffle").addEventListener("click", featureRandom);
featureRandom();
