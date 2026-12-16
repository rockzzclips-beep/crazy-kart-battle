# Publishing Crazy Kart Battle for free (Phase 10)

When you finish this guide you will have one public link like `https://crazy-kart-battle.pages.dev`.
Friends open it on any phone or PC, on any Wi-Fi or mobile data, and race you online.
**Your computer does not need to be on.** Cost: ₹0. No credit card. No domain to buy.

```
 Friends' phones / PCs
        │ https
        ▼
 Cloudflare Pages  ── the game (HTML, JS)             free, unlimited visitors
        │ wss (WebSocket)
        ▼
 Cloudflare Worker ── creates rooms, checks the website
        │
        ▼
 Durable Object    ── one per race room: the referee   free daily allowance
```

Run every command from the **project root folder** (the one that contains `client`, `server` and `shared`), in a VS Code terminal.
On Windows this is PowerShell. Take it one step at a time and wait for each command to finish.

---

## ⚠️ Money: read this first

Everything here fits in Cloudflare's **free** plans. Nothing in this guide needs a credit card.

| Never do this | Why |
|---|---|
| Click **Upgrade**, **Subscribe** or **Workers Paid** in the Cloudflare dashboard | That is the only way to be charged. It costs from $5 a month. |
| Add a payment method | Not needed. Without one, nothing can be charged. |
| Buy a domain | Not needed. You get free `pages.dev` and `workers.dev` addresses. |

**What happens at the free limits:** the free plan does not bill you. When you pass a daily limit, further online actions fail with an error until the limit resets. Solo races (Quick Race, Time Trial, Championship) always keep working, because they run inside the player's browser.

Free-plan limits that matter (from Cloudflare's pricing pages, checked in December 2026; look again before a big launch):

| What | Free allowance | Our usage |
|---|---|---|
| Website visits and downloads (Pages) | Unlimited | The game downloads about 200 KB |
| Durable Object requests | 100,000 per day | WebSocket messages count 1 request per 20 messages |
| Durable Object compute | 13,000 GB-seconds per day | A running room uses 0.125 GB, so about 28 room-hours a day |
| Durable Object database reads | 5 million rows per day | Tiny |
| Worker requests (room create / lookup) | 100,000 per day | Tiny |

The limits reset every day at **00:00 UTC, which is 5:30 AM in India**.

**How many players is that?** Your game sends a message only when a player's steering or buttons change, at most 25 a second. I estimate that is about 1,500 to 4,500 billed requests per player-hour. So the free plan covers roughly **20 to 60 player-hours of online racing per day**. For example, four friends can play about 5 to 15 hours each day. This is my estimate, not a measured number. Check the real usage as described under "Watching your usage".

---

## Step 1. Make two free accounts

1. **GitHub** (stores your code): https://github.com/signup
2. **Cloudflare** (hosts the game): https://dash.cloudflare.com/sign-up. Use an email and a password, then click the link in the email they send you. Skip any offer to add a domain or a payment method.

## Step 2. Install Git

Download from https://git-scm.com and install with the default options. Close and reopen VS Code, then check:

```
git --version
```

Tell Git who you are (use your own name and the email of your GitHub account):

```
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

## Step 3. Put the code on GitHub

First a safety check that nothing secret is in the code:

```
node scripts/preflight.mjs --secrets
```

It should say `OK`. Now create the local repository:

```
git init -b main
git add .
git commit -m "Crazy Kart Battle"
```

Then on https://github.com/new make a repository named `crazy-kart-battle`. Choose **Private** if you like. Do **not** tick "Add a README". Copy the address GitHub shows (it ends in `.git`), then run these two commands with your own address:

```
git remote add origin https://github.com/YOUR-NAME/crazy-kart-battle.git
git push -u origin main
```

A sign-in window opens. Sign in to GitHub and allow it.

## Step 4. Log in to Cloudflare from VS Code

```
cd server
npx wrangler login
cd ..
```

A browser tab opens. Click **Allow**. Check it worked:

```
cd server
npx wrangler whoami
cd ..
```

You should see your email address.

## Step 5. Create the website space

```
npm run site:create
```

It prints a line like `It will be available at https://crazy-kart-battle.pages.dev/`.
**Copy that exact address.** If you cannot see an address in the message, it is `https://` + the project name + `.pages.dev`, for example `https://crazy-kart-battle.pages.dev`. If it says the name is already taken, choose another and try again:

```
node scripts/configure.mjs --project my-kart-game-123
npm run site:create
```

## Step 6. Tell the server which website may use it

Use your real address from Step 5. Do not put a slash at the end:

```
node scripts/configure.mjs --site https://crazy-kart-battle.pages.dev
```

This stops other websites from using your server.

## Step 7. Publish the room server

```
npm run deploy:server
```

The first time, Cloudflare asks you to pick a `workers.dev` name. Type something short, like your name. When it finishes it prints an address like:

```
https://crazy-kart-server.YOURNAME.workers.dev
```

**Copy that address.** Open it in a browser. You should see `Crazy Kart Battle server is running.`

## Step 8. Tell the game where the server is

```
node scripts/configure.mjs --server https://crazy-kart-server.YOURNAME.workers.dev
```

## Step 9. Publish the game

```
npm run deploy:site
```

It builds the game and uploads it. When it finishes it prints your public address.

## Step 10. Test it for real

1. Open your `pages.dev` address on your PC. The main menu should appear.
2. On your phone, **turn off Wi-Fi** and use mobile data, then open the same address. This proves that nothing depends on your PC or your home network.
3. Phone: **Online Multiplayer → Create Room**. Copy the 5-letter code.
4. PC: **Join Room**, type the code, press Ready. Start the race from the phone.
5. Send a 💬 emote.
6. Send the link to a friend.

Save your work to GitHub:

```
git add .
git commit -m "Published"
git push
```

---

## Updating the game later

Yes, you can change and republish as often as you like, for free.

1. Make your changes (or paste in the new files I send you).
2. Check everything: `npm run check` and `npm test`
3. Publish: `npm run deploy` (it publishes the server first, then the game)
4. Save to GitHub: `git add .` then `git commit -m "what you changed"` then `git push`

Good to know:
- Players keep their coins, XP and karts, because those are saved in their own browser.
- A player who already has the page open sees the new version after they reload it.
- When a change touches online messages, always publish the server first. `npm run deploy` already does this.
- A race in progress can be interrupted by a server update. Update when nobody is racing.

**Going back to an older version:** in the Cloudflare dashboard open **Workers & Pages**, then your game, then **Deployments**, and use **Rollback** on an older one. For the server, run `npx wrangler rollback` in the `server` folder.

## Automatic updates from GitHub (optional)

The file `.github/workflows/deploy.yml` already checks every push (types, tests, build, secrets). It can also publish for you, but it is **switched off** until you do the following. Skip this if you are happy running `npm run deploy` yourself.

1. Cloudflare dashboard → your profile (top right) → **API Tokens → Create Token → Custom token → Get started**.
2. Give it two permissions: **Account → Workers Scripts → Edit** and **Account → Cloudflare Pages → Edit**. Create the token and copy it. You only see it once.
3. Find your **Account ID**: open https://dash.cloudflare.com, click **Workers & Pages**, and look for "Account ID" on the right.
4. GitHub → your repository → **Settings → Secrets and variables → Actions**:
   - Under **Secrets** add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
   - Under **Variables** add `AUTO_DEPLOY` with the value `true`.
5. From now on, every `git push` to `main` publishes by itself, after the checks pass.

I could not test this part without your accounts. If a run fails on permissions, the error names the missing permission. Add it to the token (an extra **Account Settings → Read** is the usual one) and run it again from the **Actions** tab.

The token is a secret. Never paste it into a file in the project, a chat or a screenshot. If it leaks, delete it in the Cloudflare dashboard and make a new one.

---

## Watching your usage

Look once a week, and also after a day with many friends online.

1. https://dash.cloudflare.com → **Workers & Pages**.
2. Click **crazy-kart-server** → **Metrics** to see requests per day.
3. Open **Durable Objects** in the same area to see room requests and compute time.
4. **Billing** (left menu) should show the **Free** plan and no charges. If you ever see "Workers Paid", cancel it.

If you are near a limit: ask friends to play fewer hours that day, or wait until 5:30 AM India time when it resets.

## What protects your server

- **Only your website may use it.** Other websites get a 403 error. I tested this on both room creation and the WebSocket connection.
- **The server decides everything that matters.** Positions, laps and results come from the server. Browsers only send button presses, and the server checks every message.
- **Limits.** There are message rate limits, a cap on room creation per hour, and rooms are deleted when empty or old.
- **No secrets in the code.** `npm run preflight` scans for tokens and keys, and the deploy commands refuse to run if it finds a problem.
- **Emotes are presets only.** Nobody can send free text.

Still, anyone who has your link can start rooms. Share it only with people you trust, and keep an eye on your usage.

---

## If something goes wrong

| What you see | What to do |
|---|---|
| `STOP ALLOWED_ORIGINS ... is empty` | Do Step 6. |
| `STOP client/.env.production is missing` | Do Step 8. |
| Game says "Cannot reach the game server" | Open your `workers.dev` address. If it does not show "server is running", redo Step 7. Then check Step 8 used exactly that address and rebuild with `npm run deploy:site`. |
| "Origin not allowed" or Create Room fails on the public site | The address in Step 6 must exactly match the one in your browser bar, with no slash at the end. Redo Step 6, then `npm run deploy:server`. |
| Works on Wi-Fi but not mobile data | Make sure both addresses start with `https://`. |
| `Authentication error` or "not logged in" | Run `npx wrangler login` in the `server` folder again. |
| The project name is taken | Use `node scripts/configure.mjs --project NEW-NAME`, then `npm run site:create`. |
| A change does not show up | Reload the page. If it still doesn't, hold Ctrl and press F5. On a phone, close the tab and open it again. |
| Online stops working but solo works | You may have passed a daily limit. It resets at 5:30 AM India time. Check the metrics. |
| `npm run deploy:site` says the build failed | Read the red line above it. Send it to me with a screenshot. |

Cloudflare's own help: https://developers.cloudflare.com/pages and https://developers.cloudflare.com/workers
