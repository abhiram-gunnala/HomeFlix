// Step 1: show the layout with made-up data.
// Later steps replace SAMPLE_ROWS with the real folders and videos from OneDrive.

const SAMPLE_ROWS = [
  { name: "Movies",      videos: ["Movie one", "Movie two", "Movie three", "Movie four", "Movie five"] },
  { name: "Home Videos", videos: ["Beach trip", "Birthday", "New Year"] },
  { name: "Courses",     videos: ["Lesson 1", "Lesson 2", "Lesson 3", "Lesson 4"] },
];

// Put the app name in the header and the browser tab.
document.getElementById("app-name").textContent = CONFIG.appName;
document.title = CONFIG.appName;

// Build one row: a heading plus a strip of cards you can scroll sideways.
function renderRow(row) {
  const section = document.createElement("section");
  section.className = "row";

  const heading = document.createElement("h2");
  heading.textContent = row.name;
  section.appendChild(heading);

  const strip = document.createElement("div");
  strip.className = "strip";

  for (const title of row.videos) {
    const card = document.createElement("button");
    card.className = "card";
    // textContent (not innerHTML) so a file name can never inject HTML.
    card.textContent = title;
    card.addEventListener("click", () => {
      alert(`"${title}" will play here once the player is built.`);
    });
    strip.appendChild(card);
  }

  section.appendChild(strip);
  return section;
}

// Draw every row into <main id="rows">.
const rowsContainer = document.getElementById("rows");
for (const row of SAMPLE_ROWS) {
  rowsContainer.appendChild(renderRow(row));
}
