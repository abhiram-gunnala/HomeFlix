// All the settings for the app live here, so you only change one file.
// Nothing in this file is secret: a browser app's client ID is meant to be public.

const CONFIG = {
  // Placeholder until you pick a name. Also change it in manifest.webmanifest and
  // in index.html (apple-mobile-web-app-title): those are the name under the home-screen icon.
  appName: "My Media",

  // The OneDrive folder whose subfolders become rows.
  // For your wife: she adds your shared "Media" folder to her own OneDrive
  // with "Add shortcut to My files", and the app finds it under the same name.
  mediaFolder: "Media",

  // From Entra: App registrations → your app → Overview → "Application (client) ID".
  clientId: "c4e02d43-6ff0-4eb7-ba54-cb414edbc374",

  // "consumers" = personal Microsoft accounts (outlook.com, hotmail.com, live.com...).
  authority: "https://login.microsoftonline.com/consumers",

  // Read-only permissions. Files.Read.All also covers folders shared with you.
  scopes: ["User.Read", "Files.Read.All"],
};
