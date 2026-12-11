// Microsoft sign-in with MSAL.js (the official Microsoft library, saved in js/vendor).
// We use "redirect" sign-in: the page goes to Microsoft and comes back.
// That works better on phones and installed apps than pop-up windows.

const msalApp = new msal.PublicClientApplication({
  auth: {
    clientId: CONFIG.clientId,
    authority: CONFIG.authority,
    // Come back to this same page after signing in (works on localhost and GitHub Pages).
    // "index.html" is removed so the address matches the one registered in Entra exactly.
    redirectUri: window.location.origin + window.location.pathname.replace(/index\.html$/, ""),
  },
  cache: {
    // Remember the sign-in between visits, so you don't log in every time.
    cacheLocation: "localStorage",
  },
});

const Auth = {
  // True once the client ID in config.js has been filled in.
  isConfigured() {
    return !CONFIG.clientId.startsWith("PASTE_");
  },

  // Run once when the page loads. Finishes a sign-in if we just came back
  // from Microsoft, and returns the signed-in account (or null).
  async start() {
    await msalApp.initialize();
    const result = await msalApp.handleRedirectPromise();
    const account = result?.account ?? msalApp.getAllAccounts()[0] ?? null;
    if (account) msalApp.setActiveAccount(account);
    return account;
  },

  signIn() {
    // No "pick an account" screen: if Microsoft already knows you, it comes straight back.
    return msalApp.loginRedirect({ scopes: CONFIG.scopes });
  },

  signOut() {
    return msalApp.logoutRedirect({ account: msalApp.getActiveAccount() });
  },

  // An access token proves to Microsoft Graph who you are.
  // Silent = from cache, no screen. If that fails (expired), go back to Microsoft.
  async getToken() {
    const request = { scopes: CONFIG.scopes, account: msalApp.getActiveAccount() };
    try {
      const result = await msalApp.acquireTokenSilent(request);
      return result.accessToken;
    } catch (error) {
      if (error instanceof msal.InteractionRequiredAuthError) {
        await msalApp.acquireTokenRedirect(request);
      }
      throw error;
    }
  },
};
