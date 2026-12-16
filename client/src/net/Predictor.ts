import { KartPhysics, type KartControls } from '@shared/sim/kartPhysics';
import type { TrackCore } from '@shared/sim/trackCore';
import { COUNTDOWN_TICKS, DT, INPUT } from '@shared/sim/raceSim';

/** The buttons for one simulation step: steer -100..100 and button bits (see INPUT). */
export interface InputState { s: number; f: number }

interface Entry { k: number; state: number[]; input: InputState }

const HISTORY = 256;
const TOLERANCE = 0.01;      // how different the server's numbers may be before we correct ourselves

/**
 * Client-side prediction. The browser runs its OWN kart with the same physics as the server, so
 * steering feels instant. The server is still the boss: it sends the true state of your kart,
 * and if ours differs we rewind to the server's state and replay your newest button presses.
 */
export class Predictor {
  /** The next simulation step this browser will run (a little ahead of the server). */
  tick = 0;
  finished = false;

  private hist: (Entry | null)[] = new Array(HISTORY).fill(null);
  private readonly ctl: KartControls = {
    throttle: false, brake: false, steer: 0, drift: false, nitro: false, jump: false, autoStop: false,
  };

  constructor(readonly physics: KartPhysics, private readonly track: TrackCore) {}

  /** Start (or restart) from the server's state at step k. */
  syncTo(k: number, state: number[]): void {
    this.physics.importState(state);
    this.tick = k;
    this.hist.fill(null);
  }

  private controls(k: number, input: InputState): KartControls {
    const active = k >= COUNTDOWN_TICKS && !this.finished;
    const c = this.ctl;
    const f = input.f;
    c.throttle = active && (f & INPUT.throttle) !== 0;
    c.brake = active && (f & INPUT.brake) !== 0;
    c.drift = active && (f & INPUT.drift) !== 0;
    c.nitro = active && (f & INPUT.nitro) !== 0;
    c.jump = active && (f & INPUT.jump) !== 0;
    c.steer = active ? input.s / 100 : 0;
    c.autoStop = this.finished;
    return c;
  }

  /** Runs one step with these buttons. Returns the step number that was simulated. */
  step(input: InputState): number {
    const k = this.tick;
    this.hist[k % HISTORY] = { k, state: this.physics.exportState(), input: { s: input.s, f: input.f } };
    this.physics.step(DT, this.controls(k, input), this.track);
    this.tick = k + 1;
    return k;
  }

  /**
   * The server says "at step k your kart was in this state".
   * Returns how far our drawn kart moved because of a correction (0 = prediction was right).
   */
  reconcile(k: number, state: number[]): { dx: number; dz: number } | null {
    if (k >= this.tick || this.tick - k >= HISTORY - 2) {
      // We are not ahead of the server (or the news is very old): just take the server's word
      const bx = this.physics.position.x, bz = this.physics.position.z;
      this.syncTo(k, state);
      return { dx: bx - this.physics.position.x, dz: bz - this.physics.position.z };
    }
    const mine = this.hist[k % HISTORY];
    if (mine && mine.k === k && same(mine.state, state)) return null;

    const bx = this.physics.position.x, bz = this.physics.position.z;
    this.physics.importState(state);
    let input: InputState = mine ? mine.input : { s: 0, f: 0 };
    for (let j = k; j < this.tick; j++) {
      const h = this.hist[j % HISTORY];
      if (h && h.k === j) input = h.input;
      this.hist[j % HISTORY] = { k: j, state: this.physics.exportState(), input };
      this.physics.step(DT, this.controls(j, input), this.track);
    }
    this.physics.takeEvents();           // sounds from the replay would play twice
    return { dx: bx - this.physics.position.x, dz: bz - this.physics.position.z };
  }
}

function same(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > TOLERANCE) return false;
  return true;
}
