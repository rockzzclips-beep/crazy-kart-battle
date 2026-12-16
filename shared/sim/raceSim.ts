import { TrackCore } from './trackCore';
import { TRACKS } from './trackDefs';
import { KartPhysics, type KartControls } from './kartPhysics';
import { RaceManager, COUNTDOWN_TICKS } from './raceManager';
import { AIController, PERSONALITIES, type Difficulty } from './aiController';
import { resolveKartCollisions } from './collisions';
import { PowerUpCore, itemCode } from './powerupCore';

/**
 * The race, run by the SERVER (one per room). It owns every kart: human players only send their
 * button presses, and CPU racers are driven right here. Nothing a browser says can move a kart
 * or change a position.  The same code can also run in the browser (for prediction).
 */

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

/** Button bits in an input message. */
export const INPUT = { throttle: 1, brake: 2, drift: 4, nitro: 8, jump: 16, item: 32 } as const;

/** What other players can see about a kart (bits in the snapshot). */
export const SNAP = {
  throttle: 1, brake: 2, drifting: 4, driftRight: 8, boosting: 16, nitro: 32,
  airborne: 64, shield: 128, stunned: 256, finished: 512, cpuDriven: 1024,
} as const;

export interface SimRacerInit {
  pid: string | null;          // player id, or null for a CPU racer
  name: string;
  kart: number;                // kart style (humans: their choice)
}

export interface SimOptions {
  trackIndex: number;
  laps: number;
  difficulty: Difficulty;
  racers: SimRacerInit[];
  seed: number;
}

interface QueuedInput { k: number; s: number; f: number }

export interface SimRacer {
  index: number;               // racer number (position in every list and snapshot)
  pid: string | null;
  name: string;
  kart: number;
  cpuIndex: number;            // which CPU this is (-1 for humans)
  human: boolean;
  physics: KartPhysics;
  controls: KartControls;
  ai: AIController | null;
  aiTakeover: boolean;         // a human who disconnected is driven by the computer until they return
  queue: QueuedInput[];
  cur: { s: number; f: number };
  prevItemBtn: boolean;
  late: number;                // button presses that arrived after their step (reported to the player)
}

export interface SimEvent { kind: number; racer: number; item: number }
export const EVENT_KIND = { pickup: 0, use: 1, trapHit: 2, zap: 3, shieldPop: 4, coin: 5 } as const;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MAX_QUEUE = 40;
const MAX_AHEAD = 180;          // inputs more than 3 s in the future are ignored
const FINISH_GRACE_TICKS = 60 * TICK_RATE;

export class RaceSim {
  readonly track: TrackCore;
  readonly race: RaceManager;
  readonly powerUps: PowerUpCore;
  readonly racers: SimRacer[] = [];
  readonly difficulty: Difficulty;
  tick = 0;
  order: number[] = [];
  events: SimEvent[] = [];
  firstHumanFinishTick = -1;

  private readonly rnd: () => number;
  private readonly physicsList: KartPhysics[] = [];
  private readonly indices: number[] = [];
  private readonly others: KartPhysics[] = [];

  constructor(opts: SimOptions) {
    this.rnd = mulberry32(opts.seed);
    this.difficulty = opts.difficulty;
    this.track = new TrackCore(TRACKS[opts.trackIndex]);
    this.race = new RaceManager(this.track, opts.laps);
    this.powerUps = new PowerUpCore(this.track, this.rnd);
    this.powerUps.aiSkill = opts.difficulty === 'easy' ? 1.8 : opts.difficulty === 'hard' ? 0.7 : 1;

    // Shuffle the grid so humans do not always start in front
    const slots = opts.racers.map((_, i) => i);
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(this.rnd() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    let cpu = 0;
    opts.racers.forEach((init, i) => {
      const g = this.track.gridPlace(slots[i]);
      const physics = new KartPhysics();
      physics.reset({ x: g.x, y: 0, z: g.z }, g.yaw, g.index);
      const human = init.pid !== null;
      const r: SimRacer = {
        index: i, pid: init.pid, name: init.name, kart: init.kart, cpuIndex: human ? -1 : cpu++, human,
        physics,
        controls: { throttle: false, brake: false, steer: 0, drift: false, nitro: false, jump: false, autoStop: false },
        ai: null, aiTakeover: false, queue: [], cur: { s: 0, f: 0 }, prevItemBtn: false, late: 0,
      };
      if (!human) r.ai = new AIController(this.track, opts.difficulty, PERSONALITIES[r.cpuIndex % PERSONALITIES.length], mulberry32(Math.floor(this.rnd() * 1e9)));
      this.racers.push(r);
      this.physicsList.push(physics);
      this.indices.push(g.index);
    });
    this.race.reset(this.indices.slice());
    this.powerUps.reset(this.racers.length);
    this.order = this.racers.map((_, i) => i);
  }

  slotOf(pid: string): number {
    return this.racers.findIndex((r) => r.pid === pid);
  }

  /** A human's button state, tagged with the step it should start on. Checked and size-limited. */
  setInput(index: number, k: number, steer: number, flags: number): void {
    const r = this.racers[index];
    if (!r || !r.human) return;
    if (!Number.isInteger(k) || k > this.tick + MAX_AHEAD) return;
    const s = Math.max(-100, Math.min(100, Math.round(steer)));
    const f = flags & 63;
    if (k < this.tick) r.late++;
    // keep the queue sorted by tick; inputs that arrive late simply apply as soon as possible
    if (r.queue.length >= MAX_QUEUE) r.queue.shift();
    let at = r.queue.length;
    while (at > 0 && r.queue[at - 1].k > k) at--;
    r.queue.splice(at, 0, { k, s, f });
  }

  setAiControl(index: number, on: boolean): void {
    const r = this.racers[index];
    if (!r || !r.human) return;
    r.aiTakeover = on;
    if (on && !r.ai) {
      r.ai = new AIController(this.track, 'normal', PERSONALITIES[index % PERSONALITIES.length], mulberry32(Math.floor(this.rnd() * 1e9)));
    }
    if (!on) { r.queue.length = 0; r.cur = { s: 0, f: 0 }; r.prevItemBtn = false; }
  }

  /** One physics step (1/60 s). */
  step(): void {
    const race = this.race;
    const started = race.phase !== 'countdown';
    const prog = race.racers;
    const racers = this.racers;

    // best human, for the CPU catch-up effect
    let bestHuman = -1e9;
    for (const r of racers) if (r.human && !r.aiTakeover) bestHuman = Math.max(bestHuman, prog[r.index].samples);
    if (bestHuman < -1e8) bestHuman = prog[0].samples;

    for (const r of racers) r.physics.ghost = prog[r.index].finished;

    for (const r of racers) {
      const p = prog[r.index];
      const c = r.controls;
      if (r.human && !r.aiTakeover) {
        while (r.queue.length > 0 && r.queue[0].k <= this.tick) r.cur = r.queue.shift()!;
        const f = r.cur.f;
        const active = started && !p.finished;
        c.throttle = active && (f & INPUT.throttle) !== 0;
        c.brake = active && (f & INPUT.brake) !== 0;
        c.steer = active ? r.cur.s / 100 : 0;
        c.drift = active && (f & INPUT.drift) !== 0;
        c.nitro = active && (f & INPUT.nitro) !== 0;
        c.jump = active && (f & INPUT.jump) !== 0;
        c.autoStop = p.finished;
        const itemBtn = (f & INPUT.item) !== 0;
        if (itemBtn && !r.prevItemBtn && active) this.powerUps.use(r.index, this.physicsList, this.order);
        r.prevItemBtn = itemBtn;
      } else if (!started) {
        c.throttle = c.brake = c.drift = c.nitro = c.jump = c.autoStop = false; c.steer = 0;
      } else if (p.finished) {
        c.throttle = c.brake = c.drift = c.nitro = c.jump = false; c.steer = 0; c.autoStop = true;
      } else if (r.ai) {
        this.others.length = 0;
        for (const o of racers) if (o !== r && !o.physics.ghost) this.others.push(o.physics);
        r.ai.update(DT, r.physics, this.others, bestHuman - p.samples, c, this.powerUps.hazards);
        this.powerUps.aiThink(r.index, DT, this.physicsList, this.order, r.ai.straightAhead, r.ai.hazardAhead);
        if (r.ai.wantsRespawn) { r.ai.wantsRespawn = false; r.physics.respawn(this.track); }
      }
    }

    for (const r of racers) r.physics.step(DT, r.controls, this.track);
    resolveKartCollisions(this.physicsList);
    this.powerUps.update(DT, this.physicsList, this.order);
    for (const e of this.powerUps.takeEvents()) {
      this.events.push({ kind: EVENT_KIND[e.kind], racer: e.racer, item: e.item ? itemCode(e.item) : 0 });
    }

    for (const r of racers) this.indices[r.index] = r.physics.trackIndex;
    race.update(DT, this.indices);
    this.tick++;
    if (this.tick % 10 === 0) this.order = race.ranking();

    if (this.firstHumanFinishTick < 0) {
      for (const r of racers) if (r.human && prog[r.index].finished) { this.firstHumanFinishTick = this.tick; break; }
    }
  }

  /** Is the race over for the humans? */
  get over(): boolean {
    const humans = this.racers.filter((r) => r.human);
    if (humans.length === 0) return true;
    const prog = this.race.racers;
    if (humans.every((r) => prog[r.index].finished)) return true;
    if (this.firstHumanFinishTick >= 0 && this.tick - this.firstHumanFinishTick > FINISH_GRACE_TICKS) return true;
    return this.tick > 15 * 60 * TICK_RATE;
  }

  /** Final standings (finished racers by time, everyone else by distance driven). */
  results(): { racer: number; place: number; finished: boolean; time: number }[] {
    const order = this.race.ranking();
    const prog = this.race.racers;
    return order.map((i, k) => ({ racer: i, place: k + 1, finished: prog[i].finished, time: prog[i].finished ? prog[i].finishTime : -1 }));
  }

  /** The numbers every player needs to draw the race (same for everybody). */
  snapshotBase(): Record<string, unknown> {
    const prog = this.race.racers;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const rs = this.racers.map((r) => {
      const p = r.physics, c = r.controls, g = prog[r.index];
      let fl = 0;
      if (c.throttle) fl |= SNAP.throttle;
      if (c.brake) fl |= SNAP.brake;
      if (p.drifting) fl |= SNAP.drifting;
      if (p.driftDir > 0) fl |= SNAP.driftRight;
      if (p.boosting) fl |= SNAP.boosting;
      if (p.nitroActive) fl |= SNAP.nitro;
      if (p.airborne) fl |= SNAP.airborne;
      if (p.shield > 0) fl |= SNAP.shield;
      if (p.stun > 0) fl |= SNAP.stunned;
      if (g.finished) fl |= SNAP.finished;
      if (!r.human || r.aiTakeover) fl |= SNAP.cpuDriven;
      return [
        r.index, r2(p.position.x), r2(p.position.z), r2(p.position.y), r3(p.yaw + p.slip), r2(p.speed), r2(p.steer),
        r2(p.vy), fl, r2(p.spinAngle), g.currentLap, g.finished ? r2(g.finishTime) : -1, this.powerUps.coinCount(r.index),
        itemCode(this.powerUps.item(r.index)),
      ];
    });
    return {
      t: 'snap', k: this.tick, r: rs, pl: this.order.slice(),
      bm: this.powerUps.boxMask(), cm: this.powerUps.coinMask(), bn: this.powerUps.bananaList(),
    };
  }

  /** One player's own full state (so their game can check its prediction). */
  ownState(index: number): number[] {
    return this.racers[index].physics.exportState();
  }
}

export { COUNTDOWN_TICKS };
