# Crazy Kart Battle: room server

A Cloudflare **Worker** (the front door) plus one **Durable Object per room** (the referee).
Players connect with WebSockets. The server decides everything (who is host, who may start,
how many racers, who is allowed in); the browser is never trusted.

## Run it on your computer (free, no account needed)
```bash
cd server
npm install
npm run types     # optional: makes the red squiggles in VS Code go away (creates worker-configuration.d.ts)
npm run dev
```
It listens on port 8787. You should see a line like "Ready on http://0.0.0.0:8787".

If `npm install` fails with "ERESOLVE": this folder has a `.npmrc` file that prevents it. Make sure it is there.
Keep the project OUTSIDE OneDrive (for example `C:\games\crazy-kart-battle`): OneDrive can lock the many small files that `npm install` creates. Then run the game in a second terminal (`cd client`, `npm run dev`).

Test with two browser tabs: create a room in tab 1, copy the 5-letter code, join in tab 2.
To test with your phone on the same Wi-Fi, open the game's Network address on the phone (the same one you use now).
If the phone cannot connect, Windows may ask to allow "workerd/Node" through the firewall: choose **Private networks**.

## Files
- `src/index.ts` Worker: creates rooms, checks codes, forwards WebSockets, CORS.
- `src/room.ts` Durable Object: sockets, rate limit, saving to SQLite, timers.
- `src/roomLogic.ts` the rules (no Cloudflare code inside, so it is easy to test).
- `../shared/protocol.ts` the messages, checked on every message.

## Safety built in
- Every message is checked (`parseClientMessage`): type, ranges, size (max 2 KB), names are cleaned.
- Only players really in the room can act; only the host can change settings, start or remove players.
- Reconnecting needs the secret token that was handed out at join (only its SHA-256 hash is stored).
- Rate limit: bursts of 20 messages, then 8 per second; repeated abuse closes the connection.
- Rooms expire: 5 min if nobody joins, 10 min after everyone leaves, 6 h maximum; stuck races go back to the lobby after 15 min.
- Idle rooms hibernate (WebSocket hibernation), so they use almost no compute time.

## Cost and limits (read before deploying)
Everything here is designed for the Cloudflare **Free** plan. On the free plan, when a daily limit is used up,
those operations **fail** instead of charging you. You are only billed if you yourself subscribe to the
paid plan ("Workers Paid", about $5/month). **Do not subscribe unless you decide to.**

Free-plan limits for Durable Objects at the time of writing (check the Cloudflare pricing page, they can change):
100,000 requests per day, 13,000 GB-seconds of compute per day, 100,000 SQL rows written per day, 5 GB stored.
Incoming WebSocket messages count as 1 request per 20 messages.

**Watch your usage:** Cloudflare dashboard, then Workers & Pages (your Worker's Metrics tab) and the Durable Objects page.
Look at it after your first test sessions so you know how much a game night uses.

## Live races (Phase 7)
`room.ts` runs `RaceSim` (`../shared/sim/raceSim.ts`) with a 16 ms timer while a race is on. A race is NOT saved: if the object restarts, the room goes back to the lobby.
Cost: while racing, the room is awake (about 20-25 GB-seconds for a 3-minute race against the free daily compute allowance, see above) and every ~20 incoming button messages count as one request.
