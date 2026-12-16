import type { TrackCore } from './trackCore';

export const COUNTDOWN_TICKS = 180;

export type RacePhase = 'countdown' | 'racing' | 'finished';

/** Everything the race rules need to know about one racer. */
export class RacerProgress {
  index = 0;
  prevIndex = 0;
  /** Distance driven along the track, counted in road samples (0 = start line). */
  samples = 0;
  nextCheckpoint = 0;
  lapStart = 0;
  currentLap = 1;
  readonly lapTimes: number[] = [];
  finished = false;
  finishTime = 0;
}

/**
 * Race rules for all racers: countdown, timer, checkpoints, laps, finishing and positions.
 * A lap only counts if the racer passed every checkpoint in order, so cutting the track
 * or driving backwards over the line gives nothing.
 * (In online play the SERVER will run this same logic. Never the browser.)
 * Racer 0 is always the human player.
 */
export class RaceManager {
  phase: RacePhase = 'countdown';
  /** Countdown length in physics steps (60 per second). Whole numbers, so server and game agree exactly. */
  countdownTicks = COUNTDOWN_TICKS;
  clock = 0;
  racers: RacerProgress[] = [];

  constructor(private track: TrackCore, public totalLaps = 3) {}

  setTrack(track: TrackCore, laps: number): void {
    this.track = track;
    this.totalLaps = laps;
  }

  /** One start index per racer (racer 0 = player). */
  reset(startIndices: number[]): void {
    const n = this.track.sampleCount;
    this.phase = 'countdown';
    this.countdownTicks = COUNTDOWN_TICKS;
    this.clock = 0;
    this.racers = startIndices.map((idx) => {
      const p = new RacerProgress();
      p.index = idx;
      p.prevIndex = idx;
      p.samples = idx - n;           // a little behind the start line
      return p;
    });
  }

  /** Seconds left of the countdown (for the HUD). */
  get countdownLeft(): number { return this.countdownTicks / 60; }
  set countdownLeft(v: number) { this.countdownTicks = Math.max(1, Math.round(v * 60)); }

  // --- the player's numbers (used by the HUD) ---
  private get player(): RacerProgress { return this.racers[0]; }
  /** Timer shown on screen: stops when the player finishes. */
  get raceTime(): number { return this.player?.finished ? this.player.finishTime : this.clock; }
  get currentLap(): number { return this.player ? this.player.currentLap : 1; }
  get lapTimes(): number[] { return this.player ? this.player.lapTimes : []; }
  get bestLap(): number | null { return this.lapTimes.length ? Math.min(...this.lapTimes) : null; }
  get currentLapTime(): number { return this.raceTime - (this.player?.lapStart ?? 0); }
  get allFinished(): boolean { return this.racers.length > 0 && this.racers.every((r) => r.finished); }

  /** Racer numbers sorted by place (1st first). */
  ranking(): number[] {
    const order = this.racers.map((_, i) => i);
    order.sort((a, b) => {
      const ra = this.racers[a], rb = this.racers[b];
      if (ra.finished && rb.finished) return ra.finishTime - rb.finishTime;
      if (ra.finished) return -1;
      if (rb.finished) return 1;
      return rb.samples - ra.samples;
    });
    return order;
  }

  /** @param indices current road sample of every racer, same order as reset() */
  update(dt: number, indices: number[]): void {
    const n = this.track.sampleCount;
    if (this.phase === 'countdown') {
      this.countdownTicks--;
      if (this.countdownTicks <= 0) this.phase = 'racing';
      this.racers.forEach((r, i) => { r.prevIndex = indices[i]; r.index = indices[i]; });
      return;
    }
    this.clock += dt;
    const cpCount = this.track.checkpointIndices.length;

    this.racers.forEach((r, i) => {
      const index = indices[i];
      r.index = index;
      if (!r.finished) {
        // Distance along the track (wrap-safe)
        let delta = index - r.prevIndex;
        if (delta > n / 2) delta -= n;
        else if (delta < -n / 2) delta += n;
        r.samples += delta;

        // Checkpoint: must be the NEXT one, and we must be just past it.
        const cp = this.track.checkpointIndices[r.nextCheckpoint];
        if (cp !== undefined && index >= cp && index < cp + n * 0.15) r.nextCheckpoint++;

        // Finish line: index wraps from the end of the loop back to the start.
        const crossed = r.prevIndex > n * 0.75 && index < n * 0.25;
        if (crossed && r.nextCheckpoint >= cpCount) {
          r.lapTimes.push(this.clock - r.lapStart);
          r.lapStart = this.clock;
          r.nextCheckpoint = 0;
          if (r.lapTimes.length >= this.totalLaps) {
            r.finished = true;
            r.finishTime = this.clock;
          } else {
            r.currentLap++;
          }
        }
      }
      r.prevIndex = index;
    });

    this.phase = this.player?.finished ? 'finished' : 'racing';
  }
}
