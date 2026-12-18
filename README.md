# Crazy Kart Battle

Browser-based 3D cartoon kart racing. Built in phases. Budget: ₹0.

## Status: Phase 8 of 10 (menus, garage, progression) + extras

Done so far:
- [x] Phase 8c: **14 karts**, all bought with coins at a level (only the starter Buggy is free; prices 150 to 5,000 coins, levels 2 to 15), including four new designs (Sharkster, Battle Tank, Drake and the top-priced **Dreadcrown**, an original dark-tyrant kart with a spinning rune halo); **8 nitro flame styles** bought with coins (Classic, Ice Blast, Toxic, Royal, Rainbow, Plasma, Lightning, Doom Fire), each with its own animation and sparks, shown to other players online; a Nitro tab in the garage with a live flame preview; two new badges.
- [x] Phase 8 extras: **daily challenges** (3 a day: one easy, one medium, one hard, the same for everyone on a given date; rewards paid when you finish the race; a bonus for finishing all three), a **day streak** bonus, **15 collectible badges** with coin rewards (shown in your profile and on the results card), and **online emotes / quick chat**: 12 preset messages (6 free, 6 unlocked by level), checked and rate-limited by the server (one per 1.5 s), shown in a small feed. No free text can be sent.
- [x] Phase 8: real main menu with a live demo race behind it (all 12 required entries), game-mode and track selection, Quick Race, Time Trial (no CPU or items, best-lap records), Championship (3 or 5 races, points 15/12/10/8/6/5/4/3/2/1, cup standings), Kart Garage with a 3D turntable preview (brake lights, boost and drift demos), 10 kart designs (Buggy, Racer, Cruiser free; Rocket, Monster, Bubble Bug, Wedge, Pickup, Hot Rod, Saucer unlocked with level + coins), 8 paint jobs, player profile (name, level, XP, coins, wins, podiums, best laps), XP and level system, coin rewards by finishing place, settings screen, credits. Your kart and paint show to other players online.
- [x] Phase 1: Vite + TypeScript + Three.js, procedural kart and track, chase camera, driving, walls, fixed 60 Hz physics, countdown, timer, checkpoints, 3 laps, results, keyboard + touch controls
- [x] Phase 7: live online races. The server runs the whole race (60 steps per second): human players send only their buttons; CPU racers, power-ups, item boxes, coins, collisions, checkpoints, laps, positions and finish results are all decided on the server. Your own kart is predicted in the browser (instant steering) and corrected by the server; other racers are smoothed between 20 snapshots per second. If you disconnect, the computer drives your kart until you rejoin.
- [x] Phase 6: online rooms. Cloudflare Worker + one Durable Object (SQLite) per room, WebSockets, private room codes (5 letters), join by code or invite link, lobby with players / kart / connection status / ready, host chooses track, CPU count (or fill empty slots), difficulty and laps, host starts the race, up to 12 racers, reconnect after a dropped connection, host hand-over, kick, rate limits, room expiry, server-side validation.
- [x] Phase 5: six power-ups (Nitro Boost, Shield, Banana Trap, Coin Magnet, Super Jump, Lightning Boost), item boxes, coins, rank-based item balance, CPU racers use items and dodge bananas, coins saved to your total.
- [x] Phase 4.5: Menu (pauses the race): track, kart, CPU count and difficulty, graphics Low/Medium/High/Ultra with explanations and a recommended setting, FPS counter, steering sensitivity, effects and music volume, fullscreen. HUD sizes scale with the screen so buttons never overlap. Rotate-phone message in portrait. App manifest (install to home screen for true fullscreen).
- [x] Phase 4: CPU racers (0-11, Easy/Normal/Hard, own driving styles, overtaking, obstacle avoidance, boost pads, shortcuts, stuck recovery + respawn), kart-to-kart bumping, live positions + leaderboard, final standings, grid start. Phone: reliable multi-touch and Auto Gas.
- [x] Phase 3.5: cartoon cel-shading + outlines, three redesigned karts (K key), gradient sky with sun/moon, curbs, flag poles, grandstands with a cheering crowd, boost pads, one landmark per track (volcano, ferris wheel, ice castle, rock arch, ice-cream tower)
- [x] Phase 3: five bright toy-world tracks (Tropical Paradise, Neon City, Frozen Mountain, Desert Rush, Candy Kingdom), each with its own layout, colours, scenery, ramps, obstacles, a dirt shortcut, falling snow/sprinkles, generated music and ambient sound. Choose a track from the Play menu (the 1-5 keys still switch tracks in a Quick Race).
- [x] Phase 2: drift (with 2-level mini-turbo), nitro meter, jump, drift sparks and boost flames, code-generated sound (engine, drift, nitro, jump, landing, crash, countdown, lap, win), mute key, phone HUD layout fix

NOT done yet (do not expect these to work):
- [ ] Not yet: spectating or joining a race that already started, rejoin after reloading the page (a dropped connection does reconnect), Reset (X) in online races
- [ ] Progression is saved in your browser only (guest profile). It is not protected: it never affects race results, but nothing stops someone editing their own save
- [x] Phase 10: deployment tooling for the free Cloudflare plans: `DEPLOY.md` (step by step), `npm run deploy`, a pre-launch safety check, the website allow-list for the server, and an optional GitHub Actions workflow. **You still need to run it with your own accounts: the public link does not exist until you do.**
- [ ] Optimisation pass (Phase 9)

## Publishing (free, Cloudflare + GitHub)
Follow **[DEPLOY.md](DEPLOY.md)**. In short, from the project root:
```bash
node scripts/configure.mjs --site https://YOUR-SITE.pages.dev
npm run deploy:server
node scripts/configure.mjs --server https://YOUR-SERVER.workers.dev
npm run deploy:site
```
Other useful commands: `npm run preflight` (safety check), `npm run check` (type checks), `npm test`, `npm run deploy` (server, then site).

## Requirements
- Node.js 22 LTS (22.19 or newer; the Cloudflare tool "wrangler" needs it): https://nodejs.org (check with `node -v`)
- VS Code: https://code.visualstudio.com
- Git (needed from Phase 10): https://git-scm.com

## Install and run
```bash
cd client
npm install
npm run dev
```
Open the address it prints (usually http://localhost:5173).

To test on your phone: connect the phone to the same Wi-Fi and open the
"Network" address that `npm run dev` prints (for example http://192.168.1.5:5173).

## Tests
```bash
cd client
npm install
npm test
```
Runs the progression rules (XP, levels, coins, unlocks, daily challenges, streaks, badges, damaged saves), the room and emote rules of the server, and clicks through every menu screen and the emote pad with a fake game. The server and client type-check with `npm run typecheck` in `server`, and `npm run build` in `client`.

## Controls
| Action | Keyboard | Touch |
|---|---|---|
| Accelerate | W / ↑ | GO |
| Brake / reverse | S / ↓ | BRAKE |
| Steer | A D / ← → | ◀ ▶ |
| Drift (hold while steering, release for a boost) | Space | DRIFT |
| Nitro (hold) | Shift | NITRO |
| Jump | E | JUMP |
| Use item | Q / Enter | ITEM |
| Mute | M | |
| Change track | 1 2 3 4 5 | Track button (top right) |
| Change kart | K | |
| Reset onto the road | X | RESET button |
| Restart | R | "Race again" after finishing |

## Checks
```bash
cd client
npm run typecheck   # TypeScript errors
npm run build       # production build into client/dist
```

## Folders
- `client/` the game (this is what Cloudflare Pages will host)
- `server/` Cloudflare Worker + Durable Objects (Phase 6)
- `shared/` code used by both (Phase 6)

## Costs
Phase 1 runs only on your computer. Nothing is uploaded and no account is needed.

## Menu
Tap **☰** (top right) or press **Esc / P**. Everything is chosen there: track, kart, CPU racers (0-11), difficulty, graphics, sound, fullscreen. The race pauses while the menu is open.

## Racing against CPU karts
CPU karts follow the same physics as you. In online races (Phase 6/7) the server will drive them.
Kart bumping uses simple circle collisions (no physics engine) so it behaves identically on the server.

## Power-ups
Drive through a rainbow **?** box to get one item (item boxes come back after 6 seconds). Use it with **Q / Enter** or the **ITEM** button.
Racers further back get stronger items; the leader never gets Lightning.

| Item | What it does |
|---|---|
| 🚀 Nitro Boost | 2 s boost (+18 top speed) |
| 🛡️ Shield | 7 s bubble that soaks up one banana or zap |
| 🍌 Banana Trap | dropped behind you; spins out the first racer who hits it (1.1 s). Max 8 on the track |
| 🧲 Coin Magnet | 9 s; pulls coins from 15 units away |
| ⬆️ Super Jump | one big jump (about 4.4 units high) |
| ⚡ Lightning Boost | 3 s boost (+22) and zaps the racer just ahead (1.3 s, no control) |

Coins 🪙 are collected during the race and added to a saved total when you finish (used by the garage and shop in a later phase).

## Online rooms (Phase 6)
Open the menu (☰) then **🌐 Online**.

1. Terminal 1: `cd server`, `npm install`, `npm run dev` (the room server, port 8787).
2. Terminal 2: `cd client`, `npm run dev` (the game).
3. Create a room, share the code or the invite link, friends join, press Ready, host presses Start.

Test alone with two browser WINDOWS side by side (each window/tab is a separate player; a hidden background tab freezes its game, so put them next to each other). More in `server/README.md`.
The game finds the server by itself on the same computer (port 8787). For the internet, set `VITE_SERVER_URL`
(see `client/.env.example`). To publish it, follow **DEPLOY.md**.

## How live online racing works (Phase 7)
- **Server (referee):** one Durable Object per room runs the race at 60 steps per second using the same driving code as the game (`shared/sim`). Browsers cannot move karts or set positions.
- **Your buttons:** sent about 25 times a second at most, each tagged with the race step it belongs to. The server checks the numbers and ignores nonsense.
- **Prediction:** your browser runs your own kart immediately. Every 50 ms the server sends your true state; if it differs, your kart is rewound to it and your newest presses are replayed, and the picture slides over smoothly.
- **Other racers:** drawn about 100 ms in the past, smoothed between snapshots.
- **Disconnects:** the computer drives your kart (Normal difficulty) until you reconnect (automatic, within about 3 minutes).
- **Results:** the server ends the race when everyone has finished (or 60 s after the first player finishes); unfinished racers are ranked by distance and marked DNF. Everyone returns to the lobby automatically after 45 s, or the host can press "Back to lobby".

Known limits: when another player bumps you, your kart may snap a little (the server decides collisions); item effects appear after one round trip (about 100 ms); Reset (X) is off online.
