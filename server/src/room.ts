import { DurableObject } from 'cloudflare:workers';
import { KART_COUNT, MAX_MESSAGE_BYTES, MAX_RACERS, normalizeRoomCode, parseClientMessage, type ClientMsg, type RosterEntry, type ServerMsg, type StartInfo } from '../../shared/protocol';
import { RaceSim, type SimRacerInit } from '../../shared/sim/raceSim';
import { PERSONALITIES } from '../../shared/sim/aiController';
import { RoomLogic, type Result, type RoomData } from './roomLogic';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomDO>;
  ALLOWED_ORIGINS?: string;
}

/** Stored on each WebSocket. It survives hibernation (the object sleeping while nobody sends anything). */
interface Attach { pid: string | null; t0: number }
interface Bucket { tokens: number; last: number; strikes: number }

const BUCKET_CAPACITY = 20;      // a burst of up to 20 messages...
const BUCKET_REFILL = 8;         // ...then 8 messages per second
const JOIN_TIMEOUT = 10_000;     // a socket that does not say hello in 10 s is closed

const toHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sha256(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
}
const attachOf = (ws: WebSocket): Attach | null => ws.deserializeAttachment() as Attach | null;

/**
 * ONE room = ONE Durable Object. It is the single authority: every rule is checked here,
 * never in the browser. Room data lives in the object's SQLite database, so it survives
 * the object going to sleep. Uses WebSocket hibernation so an idle room costs (almost) nothing.
 */
export class RoomDO extends DurableObject<Env> {
  private logic: RoomLogic | null = null;
  private buckets = new WeakMap<WebSocket, Bucket>();

  // The live race (only exists while a race is running; it is NOT saved, a restart returns to the lobby)
  private sim: RaceSim | null = null;
  private startBase: StartInfo | null = null;
  private pidToSlot = new Map<string, number>();
  private simStartAt = 0;
  private lastIdleSnap = 0;
  private resultsSent = false;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS room (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      const rows = ctx.storage.sql.exec("SELECT value FROM room WHERE key = 'state'").toArray();
      if (rows.length > 0) this.logic = new RoomLogic(JSON.parse(rows[0].value as string) as RoomData);
      if (this.logic && this.logic.data.status === 'racing') {   // the race itself was lost: back to the lobby
        this.logic.endRace(Date.now());
        this.save();
      }
    });
  }

  private save(): void {
    if (!this.logic) return;
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO room (key, value) VALUES ('state', ?)", JSON.stringify(this.logic.data));
  }

  // ------------------------------------------------------------------ HTTP / WebSocket entry

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      if (this.logic) return new Response('exists', { status: 409 });
      const body = (await request.json().catch(() => ({}))) as { code?: unknown };
      const code = normalizeRoomCode(body.code);
      if (!code) return new Response('bad code', { status: 400 });
      this.logic = RoomLogic.create(code, Date.now());
      this.save();
      await this.reschedule();
      return new Response('ok');
    }

    if (url.pathname === '/info') {
      const l = this.logic;
      return Response.json({
        exists: !!l, players: l ? l.data.players.length : 0, max: MAX_RACERS, status: l ? l.data.status : null,
      });
    }

    if (url.pathname.startsWith('/ws')) {
      if (!this.logic) return new Response('Room not found', { status: 404 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ pid: null, t0: Date.now() } satisfies Attach);
      const cur = await this.ctx.storage.getAlarm();
      const soon = Date.now() + JOIN_TIMEOUT + 2000;
      if (cur === null || cur > soon) await this.ctx.storage.setAlarm(soon);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  // ------------------------------------------------------------------ messages

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > MAX_MESSAGE_BYTES) {
      try { ws.close(1009, 'Message too big'); } catch { /* already closed */ }
      return;
    }
    const msg = parseClientMessage(message);
    // Button presses are small and frequent, so they cost less of the allowance than other messages
    if (!this.allow(ws, msg?.t === 'input' ? 0.25 : 1)) {
      this.send(ws, { t: 'error', code: 'rate', message: 'Too many messages. Slow down.' });
      if ((this.buckets.get(ws)?.strikes ?? 0) >= 5) { try { ws.close(1008, 'Rate limit'); } catch { /* closed */ } }
      return;
    }
    if (!msg) { this.send(ws, { t: 'error', code: 'bad', message: 'Bad message.' }); return; }
    if (msg.t === 'ping') { this.send(ws, { t: 'pong', c: msg.c, serverTime: Date.now() }); return; }

    const logic = this.logic;
    if (!logic) { try { ws.close(1011, 'Room closed'); } catch { /* closed */ } return; }
    const att = attachOf(ws) ?? { pid: null, t0: 0 };
    const now = Date.now();
    let res: Result;

    if (msg.t === 'join') {
      if (att.pid) { this.send(ws, { t: 'error', code: 'joined', message: 'Already joined.' }); return; }
      const newToken = randomHex(32);
      res = logic.join(msg, {
        newId: randomHex(16),
        newToken,
        newTokenHash: await sha256(newToken),
        givenTokenHash: msg.token ? await sha256(msg.token) : null,
      }, now);
      if (res.playerId && !res.error) {
        // The same player connecting again replaces the old connection
        for (const other of this.ctx.getWebSockets()) {
          if (other === ws || attachOf(other)?.pid !== res.playerId) continue;
          other.serializeAttachment({ pid: null, t0: 0 } satisfies Attach);
          try { other.close(4000, 'Replaced by a new connection'); } catch { /* closed */ }
        }
        ws.serializeAttachment({ pid: res.playerId, t0: att.t0 } satisfies Attach);
        if (this.sim && this.startBase) {         // came back during a race: take the kart back from the computer
          const slot = this.pidToSlot.get(res.playerId);
          if (slot !== undefined) {
            this.sim.setAiControl(slot, false);
            this.deliver([{ to: res.playerId, msg: { t: 'start', ...this.startBase, you: slot, resume: true } }]);
            this.sendSnapshots();
          }
        }
      }
    } else {
      // Membership check: the socket must belong to a player who really is in this room
      if (!att.pid || !logic.player(att.pid)) {
        this.send(ws, { t: 'error', code: 'member', message: 'Join the room first.', fatal: true });
        try { ws.close(4001, 'Not a member'); } catch { /* closed */ }
        return;
      }
      if (msg.t === 'input') {
        const slot = this.pidToSlot.get(att.pid);
        if (this.sim && slot !== undefined) this.sim.setInput(slot, msg.k, msg.s, msg.f);
        return;
      }
      res = this.apply(logic, att.pid, msg, now);
      if (msg.t === 'start' && !res.error) this.beginRace(logic, res);
      if (msg.t === 'toLobby' && !res.error) this.stopSim();
    }
    await this.finish(ws, res);
  }

  private apply(logic: RoomLogic, pid: string, msg: ClientMsg, now: number): Result {
    switch (msg.t) {
      case 'ready': return logic.setReady(pid, msg.ready, now);
      case 'profile': return logic.profile(pid, msg, now);
      case 'settings': return logic.settings(pid, msg, now);
      case 'start': return logic.start(pid, now);
      case 'toLobby': return logic.toLobby(pid, now);
      case 'kick': return logic.kick(pid, msg.playerId, now);
      case 'emote': return logic.emote(pid, msg.i, now);
      case 'leave': return logic.leave(pid, now);
      default: return { outs: [], changed: false };
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code === 1005 || code === 1006 || code > 4999 ? 1000 : code, 'closing'); } catch { /* closed */ }
    const att = attachOf(ws);
    if (!att?.pid || !this.logic) return;
    const stillHere = this.ctx.getWebSockets().some((s) => s !== ws && attachOf(s)?.pid === att.pid);
    if (stillHere) return;
    const slot = this.pidToSlot.get(att.pid);
    if (this.sim && slot !== undefined) this.sim.setAiControl(slot, true);     // the computer drives until they return
    await this.finish(null, this.logic.disconnect(att.pid, Date.now()));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    for (const s of this.ctx.getWebSockets()) {
      const a = attachOf(s);
      if (!a?.pid && now - (a?.t0 ?? 0) > JOIN_TIMEOUT) { try { s.close(4004, 'Join timeout'); } catch { /* closed */ } }
    }
    if (!this.logic) return;
    if (this.logic.data.status === 'racing' && !this.sim) {        // no race is actually running
      await this.finish(null, this.logic.endRace(now));
      return;
    }
    await this.finish(null, this.logic.tick(now));
  }

  // ------------------------------------------------------------------ helpers

  private allow(ws: WebSocket, cost = 1): boolean {
    const now = Date.now();
    let b = this.buckets.get(ws);
    if (!b) { b = { tokens: BUCKET_CAPACITY, last: now, strikes: 0 }; this.buckets.set(ws, b); }
    b.tokens = Math.min(BUCKET_CAPACITY, b.tokens + ((now - b.last) / 1000) * BUCKET_REFILL);
    b.last = now;
    if (b.tokens < cost) { b.strikes++; return false; }
    b.tokens -= cost;
    return true;
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* socket already closed */ }
  }

  private deliver(outs: Result['outs']): void {
    const sockets = this.ctx.getWebSockets();
    for (const o of outs) {
      const text = JSON.stringify(o.msg);
      for (const s of sockets) {
        const a = attachOf(s);
        if (!a?.pid) continue;
        if (o.to === '*' || a.pid === o.to) { try { s.send(text); } catch { /* closed */ } }
      }
    }
  }

  private closePlayer(pid: string, code: number, reason: string): void {
    for (const s of this.ctx.getWebSockets()) {
      if (attachOf(s)?.pid !== pid) continue;
      s.serializeAttachment({ pid: null, t0: 0 } satisfies Attach);
      try { s.close(code, reason); } catch { /* closed */ }
    }
  }

  /** Sends the results of a rule check: errors, updates, closes sockets, saves, sets the next alarm. */
  private async finish(ws: WebSocket | null, res: Result): Promise<void> {
    if (res.error && ws) {
      this.send(ws, { t: 'error', code: res.error.code, message: res.error.message, fatal: res.error.fatal });
      if (res.error.fatal) { try { ws.close(4002, res.error.code); } catch { /* closed */ } }
    }
    if (res.changed) this.save();
    this.deliver(res.outs);
    for (const id of res.kicked ?? []) this.closePlayer(id, 4003, 'Removed by the host');
    for (const id of res.removed ?? []) {
      const slot = this.pidToSlot.get(id);
      if (this.sim && slot !== undefined) this.sim.setAiControl(slot, true);
      if (!(res.kicked ?? []).includes(id)) this.closePlayer(id, 1000, 'Left the room');
    }

    if (res.expired) {
      this.stopSim();
      for (const s of this.ctx.getWebSockets()) { try { s.close(1000, 'Room closed'); } catch { /* closed */ } }
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();     // erase everything this room stored
      this.logic = null;
      return;
    }
    await this.reschedule();
  }

  private async reschedule(): Promise<void> {
    if (!this.logic) return;
    const next = this.logic.nextAlarm(Date.now());
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || cur > next || cur < Date.now()) await this.ctx.storage.setAlarm(next);
  }

  // ------------------------------------------------------------------ the live race

  /** The host pressed Start: build the race and begin simulating it at the agreed moment. */
  private beginRace(logic: RoomLogic, res: Result): void {
    const startOut = res.outs.find((o) => o.msg.t === 'start');
    if (!startOut || startOut.msg.t !== 'start') return;
    const info = startOut.msg;
    const players = [...logic.data.players].sort((a, b) => a.joinedAt - b.joinedAt);
    const racers: SimRacerInit[] = players.map((p) => ({ pid: p.id, name: p.name, kart: p.kart }));
    for (let c = 0; c < info.cpuCount; c++) racers.push({ pid: null, name: PERSONALITIES[c % PERSONALITIES.length].name, kart: (c + 1) % KART_COUNT });

    this.stopSim();
    const sim = new RaceSim({
      trackIndex: info.settings.track, laps: info.settings.laps, difficulty: info.settings.difficulty,
      racers, seed: info.seed,
    });
    this.sim = sim;
    this.pidToSlot = new Map(players.map((p, i) => [p.id, i]));
    players.forEach((p, i) => { if (!p.connected) sim.setAiControl(i, true); });
    const roster: RosterEntry[] = racers.map((r, i) => ({ i, name: r.name, kart: r.kart, cpu: sim.racers[i].cpuIndex }));
    this.startBase = { startAt: info.startAt, settings: info.settings, cpuCount: info.cpuCount, seed: info.seed, racers: roster };
    this.simStartAt = info.startAt;
    this.resultsSent = false;

    // everybody learns their own racer number
    res.outs = res.outs.filter((o) => o.msg.t !== 'start');
    players.forEach((p, i) => res.outs.push({ to: p.id, msg: { t: 'start', ...this.startBase!, you: i } }));

    this.simTimer = setInterval(() => this.runSim(), 16);
  }

  private stopSim(): void {
    if (this.simTimer !== null) { clearInterval(this.simTimer); this.simTimer = null; }
    if (this.endTimer !== null) { clearTimeout(this.endTimer); this.endTimer = null; }
    this.sim = null;
    this.startBase = null;
    this.pidToSlot.clear();
  }

  /** Runs every ~16 ms: advance the race to where the clock says it should be. */
  private runSim(): void {
    const sim = this.sim;
    if (!sim) return;
    const now = Date.now();
    const target = Math.floor(((now - this.simStartAt) * 60) / 1000);
    if (target < 0) {                                   // still waiting for the countdown to start
      if (now - this.lastIdleSnap > 250) { this.lastIdleSnap = now; this.sendSnapshots(); }
      return;
    }
    let steps = 0;
    while (sim.tick < target && steps < 8) {            // never do more than 8 steps at once
      sim.step();
      steps++;
      if (sim.tick % 3 === 0) this.sendSnapshots();     // 20 snapshots per second
    }
    if (sim.over && !this.resultsSent) this.finishRace();
  }

  private sendSnapshots(): void {
    const sim = this.sim;
    if (!sim) return;
    const base = { ...sim.snapshotBase(), ev: sim.events.map((e) => [e.kind, e.racer, e.item]) };
    sim.events.length = 0;
    const head = JSON.stringify(base).slice(0, -1);
    for (const s of this.ctx.getWebSockets()) {
      const pid = attachOf(s)?.pid;
      if (!pid) continue;
      const slot = this.pidToSlot.get(pid);
      if (slot === undefined) continue;
      const racer = sim.racers[slot];
      const extra = `,"me":${JSON.stringify(sim.ownState(slot))},"lt":${JSON.stringify(sim.race.racers[slot].lapTimes.map((x) => Math.round(x * 1000) / 1000))},"lg":${racer.late}}`;
      racer.late = 0;
      try { s.send(head + extra); } catch { /* closed */ }
    }
  }

  private finishRace(): void {
    const sim = this.sim;
    if (!sim) return;
    this.resultsSent = true;
    this.deliver([{ to: '*', msg: { t: 'results', list: sim.results() } }]);
    if (this.simTimer !== null) { clearInterval(this.simTimer); this.simTimer = null; }
    // After a short while everyone returns to the lobby by themselves
    this.endTimer = setTimeout(() => {
      this.stopSim();
      if (this.logic) void this.finish(null, this.logic.endRace(Date.now()));
    }, 45_000);
  }
}
