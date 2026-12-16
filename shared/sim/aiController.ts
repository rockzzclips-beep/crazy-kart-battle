import type { TrackCore } from './trackCore';
import { MAX_SPEED, type KartControls, type KartPhysics } from './kartPhysics';

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];

interface DiffCfg {
  speed: number;      // fraction of the safe cornering speed the CPU dares to use
  noise: number;      // steering wobble (mistakes)
  drift: boolean;
  nitro: number;      // how eagerly it uses nitro (0..1)
  shortcut: number;   // chance to take the shortcut each lap
  rubber: number;     // catch-up strength (keeps the race close)
  sight: number;      // how far ahead it spots obstacles and karts
  pads: boolean;      // aims for boost pads
}

const DIFF: Record<Difficulty, DiffCfg> = {
  easy: { speed: 0.8, noise: 0.14, drift: false, nitro: 0.1, shortcut: 0, rubber: 0.12, sight: 0.75, pads: false },
  normal: { speed: 0.92, noise: 0.06, drift: true, nitro: 0.5, shortcut: 0.3, rubber: 0.08, sight: 0.95, pads: true },
  hard: { speed: 1.0, noise: 0.025, drift: true, nitro: 0.9, shortcut: 0.85, rubber: 0.04, sight: 1.15, pads: true },
};

/** Each CPU racer has its own driving style. */
export interface Personality {
  name: string;
  lane: number;       // preferred sideways position on straights
  aggr: number;       // 0..1 how hard it cuts corners
  pace: number;       // small speed difference between racers
  drifter: boolean;   // likes to drift
}

export const PERSONALITIES: Personality[] = [
  { name: 'Zippy', lane: -3, aggr: 0.9, pace: 1.0, drifter: true },
  { name: 'Turbo', lane: 2, aggr: 0.5, pace: 0.97, drifter: false },
  { name: 'Pixel', lane: 0, aggr: 0.7, pace: 1.02, drifter: true },
  { name: 'Nova', lane: -1.5, aggr: 0.4, pace: 0.95, drifter: false },
  { name: 'Blaze', lane: 3, aggr: 1.0, pace: 1.03, drifter: true },
  { name: 'Mochi', lane: -2, aggr: 0.6, pace: 0.98, drifter: false },
  { name: 'Rocket', lane: 1, aggr: 0.8, pace: 1.0, drifter: true },
  { name: 'Bolt', lane: 0, aggr: 0.5, pace: 0.96, drifter: false },
  { name: 'Sunny', lane: 2.5, aggr: 0.9, pace: 1.01, drifter: true },
  { name: 'Comet', lane: -2.5, aggr: 0.7, pace: 0.99, drifter: false },
  { name: 'Gizmo', lane: 1.5, aggr: 0.6, pace: 0.97, drifter: true },
];

// ---------------------------------------------------------------- track knowledge

interface AIMap {
  radius: Float32Array;   // corner radius at every road sample
  vmax: Float32Array;     // fastest safe speed there
  inner: Int8Array;       // which side (+1 right / -1 left) is the inside of the corner
}
const maps = new WeakMap<TrackCore, AIMap>();

function getMap(track: TrackCore): AIMap {
  const cached = maps.get(track);
  if (cached) return cached;
  const n = track.sampleCount;
  const k = 4;
  const radius = new Float32Array(n);
  const vmax = new Float32Array(n);
  const inner = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const a = track.centers[(i - k + n) % n], b = track.centers[i], d = track.centers[(i + k) % n];
    const A = Math.hypot(b.x - d.x, b.z - d.z), B = Math.hypot(a.x - d.x, a.z - d.z), C = Math.hypot(a.x - b.x, a.z - b.z);
    const cross = Math.abs((b.x - a.x) * (d.z - a.z) - (b.z - a.z) * (d.x - a.x));
    const R = Math.min(1000, (A * B * C) / (2 * cross + 1e-6));
    radius[i] = R;
    // From the steering model: v = 2.1 R / (1 + 0.0175 R), with a safety margin
    vmax[i] = Math.min(MAX_SPEED, (2.1 * R) / (1 + 0.0175 * R)) * 0.92;
    const t0 = track.tangents[i], t1 = track.tangents[(i + 4) % n];
    inner[i] = t0.x * t1.z - t0.z * t1.x < 0 ? -1 : 1;
  }
  const m = { radius, vmax, inner };
  maps.set(track, m);
  return m;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrap = (a: number) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

/**
 * A computer driver. It produces the same controls a human would (throttle, brake, steer,
 * drift, nitro) so CPU karts obey exactly the same physics as the player.
 * It uses only data the server will also have, so online CPU racers can run on the server.
 */
export class AIController {
  /** Set when the driver is hopelessly stuck; the game then puts the kart back on the road. */
  wantsRespawn = false;
  /** Updated every step: is a long straight coming up / is something in the way? (used for item decisions) */
  straightAhead = false;
  hazardAhead = false;

  private readonly cfg: DiffCfg;
  private readonly map: AIMap;
  private clock = 0;
  private noise = 0;
  private noiseT = 0;
  private stuckT = 0;
  private recoverT = 0;
  private stuckCount = 0;
  private goodT = 0;
  private driftHeld = false;
  private nitroT = 0;
  private nitroCool: number;
  private useShortcut = false;
  private decided = false;
  private followSpeed = 1e9;

  constructor(
    private readonly track: TrackCore,
    difficulty: Difficulty,
    private readonly pers: Personality,
    private readonly rnd: () => number,
  ) {
    this.cfg = DIFF[difficulty];
    this.map = getMap(track);
    this.nitroCool = 2 + rnd() * 3;
  }

  /**
   * @param others    every other racer's physics (for overtaking and avoiding)
   * @param gap       road samples between this racer and the player (+ = this racer is behind)
   */
  update(dt: number, me: KartPhysics, others: KartPhysics[], gap: number, out: KartControls, hazards: { f: number; lat: number }[] = []): void {
    const t = this.track, n = t.sampleCount, ds = t.spacing, HW = t.halfWidth, cfg = this.cfg, map = this.map;
    this.clock += dt;
    out.throttle = false; out.brake = false; out.steer = 0;
    out.drift = false; out.nitro = false; out.jump = false; out.autoStop = false;

    const idx = me.trackIndex, speed = me.speed;
    const c = t.centers[idx], r = t.rights[idx], tan = t.tangents[idx];
    const myLat = (me.position.x - c.x) * r.x + (me.position.z - c.z) * r.z;
    const dyaw = wrap(Math.atan2(tan.x, tan.z) - me.yaw);

    if (me.airborne) { out.throttle = true; return; }

    {
      let minR = 1e9;
      for (let j = 0; j <= 30; j += 3) minR = Math.min(minR, map.radius[(idx + j) % n]);
      this.straightAhead = minR > 110;
    }

    // ---- Recovering from being stuck: reverse while turning back toward the road ----
    if (this.recoverT > 0) {
      this.recoverT -= dt;
      out.brake = true;
      out.steer = -clamp(dyaw * 2, -1, 1);
      return;
    }
    if (Math.abs(speed) < 2.5 || (Math.abs(dyaw) > 2.4 && speed < 8)) this.stuckT += dt;
    else this.stuckT = Math.max(0, this.stuckT - dt * 2);
    if (speed > 15) { this.goodT += dt; if (this.goodT > 4) this.stuckCount = 0; } else this.goodT = 0;
    if (this.stuckT > 1.3) {
      this.stuckT = 0;
      this.stuckCount++;
      if (this.stuckCount >= 3) { this.wantsRespawn = true; this.stuckCount = 0; }
      else this.recoverT = 1.0;
    }

    // ---- Decide whether to take the shortcut this lap ----
    const z = t.shortcutZone;
    if (cfg.shortcut > 0) {
      if (!this.decided && idx >= z.a - 34 && idx < z.a - 24) { this.decided = true; this.useShortcut = this.rnd() < cfg.shortcut; }
      if (this.decided && idx > z.b + 6) this.decided = false;
    }

    // ---- Where to aim ----
    const lookN = clamp(Math.round((Math.max(speed, 8) * 0.3) / ds) + 3, 5, 18);
    const li = (idx + lookN) % n;
    const cl = t.centers[li], rl = t.rights[li];
    let lat = this.pers.lane;
    const R = map.radius[li];
    if (R < 70) lat += map.inner[li] * Math.min(3.2, ((70 - R) / 70) * 4.5) * this.pers.aggr;   // cut the corner
    if (cfg.pads) {
      for (const p of t.padList) {
        const ahead = ((p.f - idx + n) % n) * ds;
        if (ahead > 3 && ahead < 32) { lat = p.lat; break; }
      }
    }
    lat = this.avoidLat(idx, myLat, speed, others, lat, hazards);

    let tx = 0, tz = 0, onBranch = false;
    if (this.useShortcut && idx >= z.a - 16 && idx <= z.b + 2) {
      const path = t.branchPath;
      let bi = 0, bd = 1e9;
      for (let k = 0; k < path.length; k++) {
        const dx = path[k].x - me.position.x, dz = path[k].z - me.position.z;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; bi = k; }
      }
      if (idx >= z.a - 2 && Math.sqrt(bd) < t.branchHalfWidth + 6 && bi < path.length - 2) {
        const pt = path[Math.min(path.length - 1, bi + 4)];
        tx = pt.x; tz = pt.z; onBranch = true;
      } else if (idx < z.a - 1) {
        lat = z.inner * (HW - 2.6);          // line up on the inside lane
      }
    }
    if (!onBranch) {
      lat = clamp(lat, -(HW - 2.8), HW - 2.8);
      tx = cl.x + rl.x * lat;
      tz = cl.z + rl.z * lat;
    }

    // ---- Steering ----
    const d = wrap(Math.atan2(tx - me.position.x, tz - me.position.z) - me.yaw);
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noiseT = 0.3 + this.rnd() * 0.4; this.noise = (this.rnd() - 0.5) * 2 * cfg.noise; }
    const steer = clamp(d * 2.4 + this.noise, -1, 1);
    out.steer = steer;

    // ---- Speed ----
    let vmax = MAX_SPEED;
    const m = clamp(Math.ceil((Math.max(speed, 10) * 0.9) / ds), 6, 45);
    for (let j = 0; j <= m; j++) {
      const v = map.vmax[(idx + j) % n];
      if (v < vmax) vmax = v;
    }
    const rubber = 1 + clamp(gap / 60, -1, 1) * cfg.rubber;
    vmax *= cfg.speed * this.pers.pace * rubber;
    const ad = Math.abs(d);
    if (ad > 1.0) vmax = Math.min(vmax, 12);
    else if (ad > 0.6) vmax = Math.min(vmax, 24);
    if (onBranch) vmax = Math.min(vmax, 30);
    if (this.followSpeed < 1e8) vmax = Math.min(vmax, this.followSpeed + 3);

    if (speed < vmax - 1) out.throttle = true;
    else if (speed > vmax + 4 && speed > 6) out.brake = true;

    // ---- Drifting through corners ----
    if (cfg.drift && this.pers.drifter) {
      let minR = 1e9;
      for (let j = 0; j <= 12; j++) minR = Math.min(minR, map.radius[(idx + j) % n]);
      const wanted = -map.inner[(idx + 6) % n];
      const turning = Math.sign(steer) === wanted && Math.abs(steer) > 0.45;
      if (!this.driftHeld) {
        if (minR < 46 && speed > 22 && turning && !onBranch) this.driftHeld = true;
      } else if (minR > 60 || (me.driftLevel >= 2 && minR > 46) || (!turning && !me.drifting) || speed < 16) {
        this.driftHeld = false;     // letting go cashes in the drift boost
      }
      out.drift = this.driftHeld;
    }

    // ---- Nitro on long straights ----
    this.nitroCool -= dt;
    if (this.nitroT > 0) {
      this.nitroT -= dt;
      out.nitro = me.nitro > 6;
    } else if (cfg.nitro > 0 && this.nitroCool <= 0 && me.nitro > 40 && speed > 25 && !onBranch) {
      let minR = 1e9;
      for (let j = 0; j <= 30; j += 3) minR = Math.min(minR, map.radius[(idx + j) % n]);
      if (minR > 110 && this.rnd() < cfg.nitro * dt * 3) {
        this.nitroT = 1 + this.rnd() * 1.2;
        this.nitroCool = 3 + this.rnd() * 4;
      }
    }
  }

  /** Steers around obstacles and slower karts. Returns the sideways position to aim for. */
  private avoidLat(idx: number, myLat: number, speed: number, others: KartPhysics[], lat: number, hazards: { f: number; lat: number }[]): number {
    const t = this.track, n = t.sampleCount, ds = t.spacing, HW = t.halfWidth;
    const look = Math.min(28, 9 + speed * 0.55) * this.cfg.sight;
    let bestAhead = 1e9, bestLat = 0, bestIsKart = false, bestSpeed = 0;

    for (const o of t.obstacles) {
      const ahead = ((o.f - idx + n) % n) * ds;
      if (ahead > 1 && ahead < look && Math.abs(o.lat - myLat) < 3.4 && ahead < bestAhead) {
        bestAhead = ahead; bestLat = o.lat; bestIsKart = false;
      }
    }
    for (const h of hazards) {        // banana peels
      const ahead = ((h.f - idx + n) % n) * ds;
      if (ahead > 1 && ahead < look && Math.abs(h.lat - myLat) < 3.0 && ahead < bestAhead) {
        bestAhead = ahead; bestLat = h.lat; bestIsKart = false;
      }
    }
    for (const k of others) {
      const ki = k.trackIndex;
      const ahead = ((ki - idx + n) % n) * ds;
      if (ahead > 0.5 && ahead < look * 0.85 && ahead < bestAhead) {
        const kc = t.centers[ki], kr = t.rights[ki];
        const klat = (k.position.x - kc.x) * kr.x + (k.position.z - kc.z) * kr.z;
        if (Math.abs(klat - myLat) < 3.6) { bestAhead = ahead; bestLat = klat; bestIsKart = true; bestSpeed = k.speed; }
      }
    }

    this.followSpeed = 1e9;
    this.hazardAhead = bestAhead < 1e8 && !bestIsKart;
    if (bestAhead >= 1e8) return lat;
    const gap = 3.6, room = HW - 2.8;
    let target = bestLat >= myLat ? bestLat - gap : bestLat + gap;     // pass on the side we are already on
    if (target > room) target = bestLat - gap;
    else if (target < -room) target = bestLat + gap;
    if (bestIsKart && bestAhead < 6) this.followSpeed = bestSpeed;      // don't ram a kart we cannot pass yet
    return target;
  }
}
