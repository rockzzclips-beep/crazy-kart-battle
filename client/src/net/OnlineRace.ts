import type { ClientMsg, ResultEntry, RosterEntry, SnapMsg, StartInfo } from '@shared/protocol';
import type { KartPhysics } from '@shared/sim/kartPhysics';
import type { TrackCore } from '@shared/sim/trackCore';
import { COUNTDOWN_TICKS, TICK_RATE } from '@shared/sim/raceSim';
import { itemFromCode, type PowerUpType } from '@shared/sim/powerupCore';
import { Predictor, type InputState } from './Predictor';

/** The little bit of the network connection this needs (so it can be tested without a browser). */
export interface NetLike {
  connected: boolean;
  send(msg: ClientMsg): void;
  latency: number;                // round trip, ms
  serverNow(): number;            // the server's clock, ms
}

/** How another racer looks right now (smoothed between snapshots). */
export interface RemoteView {
  x: number; z: number; y: number; yaw: number; speed: number; steer: number; vy: number;
  flags: number; spin: number; lap: number; fin: number; coins: number; item: number;
}

interface Sample { k: number; a: number[] }

const TICK_MS = 1000 / TICK_RATE;
const INTERP_TICKS = 6;          // other racers are drawn 100 ms in the past, so they move smoothly
const JITTER_MS = 50;            // extra safety margin for button presses to reach the server in time
const BUFFER = 24;

/**
 * Everything the game needs for a live online race:
 *  - sends your button presses to the server,
 *  - predicts your own kart (instant steering) and fixes it when the server disagrees,
 *  - smooths the other racers, and keeps positions, laps and results from the server.
 */
export class OnlineRace {
  readonly roster: RosterEntry[];
  readonly me: number;
  readonly pred: Predictor;
  totalLaps: number;

  // from the server
  order: number[] = [];
  place = 1;
  currentLap = 1;
  lapTimes: number[] = [];
  finished = false;
  finishTime = 0;
  coins = 0;
  item: PowerUpType | null = null;
  over = false;
  results: ResultEntry[] | null = null;
  synced = false;
  justSynced = false;

  // visual error smoothing for the player's own kart
  errX = 0;
  errZ = 0;

  private readonly startAt: number;
  private readonly buffers = new Map<number, Sample[]>();
  private latest: SnapMsg | null = null;
  private corr = 0;                         // small clock correction from snapshots (ticks)
  private lastSent: InputState = { s: 0, f: 0 };
  private lastSentAt = 0;
  private tokens = 8;
  private pendingTag: number | null = null;
  private events: number[][] = [];
  private worldDirty = false;
  private extraLead = 0;                  // grows when the server says our button presses arrive late
  private lastLateAt = 0;

  constructor(private readonly net: NetLike, track: TrackCore, physics: KartPhysics, info: StartInfo) {
    this.roster = info.racers ?? [];
    this.me = info.you ?? 0;
    this.totalLaps = info.settings.laps;
    this.startAt = info.startAt;
    this.pred = new Predictor(physics, track);
  }

  /** After a dropped connection: wait for the next snapshot and start from the server's state. */
  resync(): void {
    this.synced = false;
    this.lastSent = { s: 0, f: 0 };      // the server forgot our buttons while we were away: send them again
    this.pendingTag = null;
  }

  // ------------------------------------------------------------------ clock

  /** Which simulation step the server is on right now (can be negative before the start). */
  estTick(): number {
    return ((this.net.serverNow() - this.startAt) / TICK_MS) + this.corr;
  }

  private leadTicks(): number {
    return Math.max(3, (this.net.latency / 2 + JITTER_MS) / TICK_MS) + this.extraLead;
  }

  // ------------------------------------------------------------------ numbers for the HUD

  get phase(): 'countdown' | 'racing' | 'finished' {
    if (this.finished) return 'finished';
    return this.estTick() < COUNTDOWN_TICKS ? 'countdown' : 'racing';
  }
  get countdownLeft(): number { return Math.max(0, (COUNTDOWN_TICKS - this.estTick()) / TICK_RATE); }
  get raceTime(): number {
    if (this.finished) return this.finishTime;
    return Math.max(0, (this.estTick() - COUNTDOWN_TICKS) / TICK_RATE);
  }
  get bestLap(): number | null { return this.lapTimes.length ? Math.min(...this.lapTimes) : null; }

  finishInfo(sid: number): { finished: boolean; time: number } {
    const a = this.latest?.r.find((x) => x[0] === sid);
    return a && a[11] >= 0 ? { finished: true, time: a[11] } : { finished: false, time: 0 };
  }

  // ------------------------------------------------------------------ from the server

  onSnapshot(m: SnapMsg): void {
    this.latest = m;
    // nudge our clock toward the server's real step count (only matters if the server is lagging)
    if (m.k > 10) {
      const implied = m.k + (this.net.latency / 2) / TICK_MS - ((this.net.serverNow() - this.startAt) / TICK_MS);
      this.corr += (implied - this.corr) * 0.05;
      this.corr = Math.max(-30, Math.min(30, this.corr));
    }
    for (const a of m.r) {
      let buf = this.buffers.get(a[0]);
      if (!buf) { buf = []; this.buffers.set(a[0], buf); }
      buf.push({ k: m.k, a });
      if (buf.length > BUFFER) buf.shift();
    }
    const mine = m.r.find((a) => a[0] === this.me);
    if (mine) {
      this.currentLap = mine[10];
      this.coins = mine[12];
      this.item = itemFromCode(mine[13]);
      if (mine[11] >= 0 && !this.finished) { this.finished = true; this.finishTime = mine[11]; this.pred.finished = true; }
    }
    if (m.lt) this.lapTimes = m.lt;
    if (m.lg && m.lg > 0) { this.extraLead = Math.min(10, this.extraLead + (m.lg > 3 ? 2 : 1)); this.lastLateAt = performance.now(); }
    this.order = m.pl;
    this.place = m.pl.indexOf(this.me) + 1;
    for (const e of m.ev) this.events.push(e);
    this.worldDirty = true;

    if (m.me) {
      if (!this.synced) {
        this.pred.syncTo(m.k, m.me);
        this.synced = true;
        this.justSynced = true;
      } else {
        const fix = this.pred.reconcile(m.k, m.me);
        if (fix) {
          const jump = Math.hypot(fix.dx, fix.dz);
          if (jump > 6) { this.errX = 0; this.errZ = 0; }          // a big jump (respawn): just snap
          else { this.errX += fix.dx; this.errZ += fix.dz; }       // small fix: slide the picture over smoothly
        }
      }
    }
  }

  onResults(list: ResultEntry[]): void {
    this.over = true;
    this.results = list;
  }

  /** Item boxes, coins and bananas, if they changed since the last call. */
  takeWorld(): { bm: number; cm: number[]; bn: number[][] } | null {
    if (!this.worldDirty || !this.latest) return null;
    this.worldDirty = false;
    return { bm: this.latest.bm, cm: this.latest.cm, bn: this.latest.bn };
  }

  /** Power-up events that happened to YOUR kart [kind, racer, item]. */
  takeMyEvents(): number[][] {
    const mine = this.events.filter((e) => e[1] === this.me);
    this.events.length = 0;
    return mine;
  }

  // ------------------------------------------------------------------ every frame

  /** Runs your kart forward to where it should be and sends button changes to the server. */
  update(dtSeconds: number, readInput: () => InputState, nowMs: number): void {
    this.justSynced = false;
    if (!this.synced) return;
    const target = Math.ceil(this.estTick() + this.leadTicks());
    let steps = 0;
    while (this.pred.tick < target && steps < 6) {
      const input = readInput();
      const k = this.pred.step(input);
      if (input.s !== this.lastSent.s || input.f !== this.lastSent.f) {
        if (this.pendingTag === null) this.pendingTag = k;          // the step where the change really happened
        // a small allowance of messages (about 25 a second), so a burst of changes is never delayed
        this.tokens = Math.min(8, this.tokens + ((nowMs - this.lastSentAt) / 1000) * 25);
        this.lastSentAt = nowMs;
        if (this.net.connected && this.tokens >= 1) {
          this.tokens -= 1;
          this.net.send({ t: 'input', k: Math.max(0, this.pendingTag), s: input.s, f: input.f });
          this.lastSent = { s: input.s, f: input.f };
          this.pendingTag = null;
        }
      } else {
        this.pendingTag = null;
      }
      steps++;
    }
    if (this.extraLead > 0 && nowMs - this.lastLateAt > 4000) { this.extraLead--; this.lastLateAt = nowMs; }   // slowly relax again
    const fade = Math.exp(-dtSeconds * 8);
    this.errX *= fade;
    this.errZ *= fade;
  }

  // ------------------------------------------------------------------ other racers

  /** Where another racer is drawn (100 ms behind the server, smoothed). */
  remoteView(sid: number): RemoteView | null {
    const buf = this.buffers.get(sid);
    if (!buf || buf.length === 0) return null;
    const rt = this.estTick() - INTERP_TICKS;
    const first = buf[0], last = buf[buf.length - 1];
    if (rt <= first.k) return toView(first.a);
    if (rt >= last.k) {
      // a little guessing ahead if the newest snapshot is late (never more than 150 ms)
      const v = toView(last.a);
      const dt = Math.min(rt - last.k, 9) / TICK_RATE;
      v.x += Math.sin(v.yaw) * v.speed * dt;
      v.z += Math.cos(v.yaw) * v.speed * dt;
      return v;
    }
    let i = 0;
    while (i < buf.length - 2 && buf[i + 1].k <= rt) i++;
    const a = buf[i], b = buf[i + 1];
    const u = (rt - a.k) / Math.max(1, b.k - a.k);
    const va = toView(a.a), vb = toView(b.a);
    let dy = vb.yaw - va.yaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    return {
      x: va.x + (vb.x - va.x) * u, z: va.z + (vb.z - va.z) * u, y: va.y + (vb.y - va.y) * u,
      yaw: va.yaw + dy * u, speed: va.speed + (vb.speed - va.speed) * u, steer: va.steer + (vb.steer - va.steer) * u,
      vy: vb.vy, flags: vb.flags, spin: vb.spin, lap: vb.lap, fin: vb.fin, coins: vb.coins, item: vb.item,
    };
  }
}

function toView(a: number[]): RemoteView {
  return { x: a[1], z: a[2], y: a[3], yaw: a[4], speed: a[5], steer: a[6], vy: a[7], flags: a[8], spin: a[9], lap: a[10], fin: a[11], coins: a[12], item: a[13] };
}
