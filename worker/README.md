# The helper (Cloudflare Worker)

The helper reads your OneDrive for the app, so nobody has to sign in to Microsoft.
You and your wife only type the PIN once on each device.
It runs on Cloudflare's free plan.

You set it up once. Run every command in the VS Code terminal, inside the `worker` folder.

## 1. Cloudflare account

1. Sign up for free at <https://dash.cloudflare.com/sign-up>. No card is needed.
2. In VS Code, open a terminal and run:

   ```
   cd worker
   npm install
   npx wrangler login
   ```

   A browser opens. Click **Allow**.

## 2. Deploy the helper

```
npx wrangler deploy
```

At the end it prints your helper's address, for example
`https://homeflix.yourname.workers.dev`. Keep it. The steps below call it **HELPER**.
(The first deploy also creates the small storage it needs.)

## 3. Microsoft (Entra) settings

In <https://entra.microsoft.com> → **App registrations** → your app:

1. **Authentication** → **Add a platform** → **Web**. Redirect URI: `HELPER/callback`
   (for example `https://homeflix.yourname.workers.dev/callback`). Click **Configure**.
2. **Certificates & secrets** → **New client secret** → expiry 24 months → **Add**.
   Copy the **Value** right away, because it's only shown once.
   Set a reminder to renew it before it expires.

## 4. Add the secrets

Run each command and paste the value when it asks.
The values are stored encrypted by Cloudflare and never go into the code.

```
npx wrangler secret put MS_CLIENT_SECRET
npx wrangler secret put APP_PIN
npx wrangler secret put SESSION_SECRET
npx wrangler secret put SETUP_KEY
```

- `MS_CLIENT_SECRET`: the secret value from step 3.
- `APP_PIN`: the PIN you and your wife will type (8 digits or more).
- `SESSION_SECRET` and `SETUP_KEY`: long random texts. Make one with
  `node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"`. Keep the SETUP_KEY for the next step.

## 5. Connect your OneDrive (one time)

Open `HELPER/setup?key=YOUR_SETUP_KEY` in your browser and sign in with your Microsoft account.
When you see **"✅ Connected to your OneDrive"**, you're done.

To connect again later (for example after changing permissions), add `&reconnect=yes`:
`HELPER/setup?key=YOUR_SETUP_KEY&reconnect=yes`.

**Check the helper:** open `HELPER/` for the settings checklist, or `HELPER/?key=YOUR_SETUP_KEY`
to also test OneDrive (reads the Media folder and asks for the start of one video).

## 6. Point the app at the helper

In `js/config.js`, set `workerUrl` to HELPER. Then commit and push.

## Later

- **Change the PIN:** run `npx wrangler secret put APP_PIN` and `npx wrangler secret put SESSION_SECRET`
  (with a new random value). Every device then has to enter the new PIN.
- **"Microsoft login problem" in the app:** the client secret expired or your Microsoft password changed.
  Make a new secret (step 3.2), save it with `npx wrangler secret put MS_CLIENT_SECRET`, then open the setup link again
  with `&reconnect=yes`.
- **Security:** the helper only plays videos inside the Media folder, asks Microsoft for read-only access to your own
  files (`Files.Read`), and limits wrong PINs (8 per address per 15 minutes, 30 per hour across everyone; after that, new devices wait an hour, but devices already unlocked keep working).
- **See what the helper is doing:** `npx wrangler tail`.
