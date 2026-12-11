// Talks to Microsoft Graph, the web API for OneDrive.
// Everything here only READS your files.

const GRAPH = "https://graph.microsoft.com/v1.0";

// Fetch one Graph URL with your access token and return the JSON.
async function graphGet(url) {
  const token = await Auth.getToken();
  const response = await fetch(url.startsWith("http") ? url : GRAPH + url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const error = new Error(`Graph error ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// Graph returns big folders in pages of ~200 items. Follow every page.
async function listChildren(driveId, itemId) {
  const items = [];
  let url = `/drives/${driveId}/items/${itemId}/children?$top=200&$expand=thumbnails`;
  while (url) {
    const page = await graphGet(url);
    items.push(...page.value);
    url = page["@odata.nextLink"];
  }
  return items;
}

// Videos are files whose type starts with "video/" (mp4, mkv, mov...).
function isVideo(item) {
  return item.file?.mimeType?.startsWith("video/") || Boolean(item.video);
}

// Remove the extension: "Beach trip.mp4" → "Beach trip".
function cleanTitle(fileName) {
  return fileName.replace(/\.[^.]+$/, "");
}

// The bits of a OneDrive file the app needs.
function toVideo(file, driveId) {
  return {
    id: file.id,
    driveId,
    title: cleanTitle(file.name),
    thumbnail: file.thumbnails?.[0]?.large?.url ?? null,
  };
}

// A–Z, but "Part 2" before "Part 10".
function sortVideos(videos) {
  videos.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}

// Find the Media folder in your OneDrive.
// If it's a shortcut to someone else's folder (your wife's case), Graph returns a
// "remoteItem" that points to the owner's drive, so we read from there instead.
async function findMediaFolder() {
  const root = await graphGet(`/me/drive/root/children?$top=200&$select=id,name,folder,remoteItem,parentReference`);
  const match = root.value.find(
    (item) => item.name.toLowerCase() === CONFIG.mediaFolder.toLowerCase()
  );
  if (!match) return null;
  if (match.remoteItem) {
    return { driveId: match.remoteItem.parentReference.driveId, itemId: match.remoteItem.id };
  }
  return { driveId: match.parentReference.driveId, itemId: match.id };
}

// Build the rows: one per subfolder of Media, each with its videos,
// plus a row for videos sitting directly in Media.
// Subfolders are loaded at the same time (Promise.all) so it's faster.
async function loadLibrary() {
  const media = await findMediaFolder();
  if (!media) return null;

  const children = await listChildren(media.driveId, media.itemId);
  const folders = children.filter((item) => item.folder || item.remoteItem?.folder);

  // Videos placed directly in Media (not in a subfolder) get their own row first.
  const looseVideos = children.filter(isVideo).map((file) => toVideo(file, media.driveId));
  sortVideos(looseVideos);

  const rows = await Promise.all(
    folders.map(async (folder) => {
      const driveId = folder.remoteItem?.parentReference.driveId ?? folder.parentReference.driveId;
      const itemId = folder.remoteItem?.id ?? folder.id;
      const files = await listChildren(driveId, itemId);
      const videos = files.filter(isVideo).map((file) => toVideo(file, driveId));
      sortVideos(videos);
      return { name: folder.name, videos };
    })
  );

  const folderRows = rows
    .filter((row) => row.videos.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  return looseVideos.length
    ? [{ name: CONFIG.mediaFolder, videos: looseVideos }, ...folderRows]
    : folderRows;
}

// Ask for a fresh, temporary download link right before playing.
// These links expire after about an hour, so we never store them.
async function getStreamUrl(video) {
  const item = await graphGet(`/drives/${video.driveId}/items/${video.id}?$select=id,@microsoft.graph.downloadUrl`);
  return item["@microsoft.graph.downloadUrl"];
}
