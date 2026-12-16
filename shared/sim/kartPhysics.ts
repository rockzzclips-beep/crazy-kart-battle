import { Vec3, type Vec3Like } from './vec';
import type { TrackCore } from './trackCore';

export interface KartControls {
  throttle: boolean;
  brake: boolean;
  /** +1 = left, -1 = right */
  steer: number;
  drift: boolean;
  nitro: boolean;
  jump: boolean;
  /** When true (after the finish) the kart rolls to a stop by itself. */
  autoStop: boolean;
}

/** One-shot things that happened during physics steps (used for sound and effects). */
export interface KartEvents {
  jumped: boolean;
  landed: boolean;
  wallHit: boolean;
  /** 0 = none, 1 = small drift boost, 2 = big drift boost */
  driftBoost: number;
}

const STUN_CONTROLS: KartControls = {
  throttle: false, brake: false, steer: 0, drift: false, nitro: false, jump: false, autoStop: false,
};
export type StunKind = 'none' | 'spin' | 'zap';

export const MAX_SPEED = 42;          // world units per second (display = x3 km/h)
export const NITRO_BONUS = 16;        // extra top speed while nitro is on
const MAX_REVERSE = 14;
const ACCEL = 32;
const BRAKE_FORCE = 48;
const REVERSE_ACCEL = 18;
const ROLLING_DRAG = 7;
const AUTO_STOP_DECEL = 22;
const OVERSPEED_DECEL = 20;           // how fast we settle back after a boost ends
const TURN_RATE = 2.1;                // radians per second at best grip
const KART_HALF_WIDTH = 1.15;
const KART_RADIUS = 1.3;         // for obstacle collisions
const PAD_TIME = 1.2;            // boost pad: seconds of boost
const PAD_BONUS = 16;            // boost pad: extra top speed
const DIRT_FACTOR = 0.9;         // top-speed multiplier on the shortcut dirt road

// Nitro
const NITRO_DRAIN = 34;               // meter units per second (meter is 0..100)
const NITRO_REGEN = 2.5;
const NITRO_REGEN_DRIFT = 12;

// Drift
const DRIFT_MIN_SPEED = 14;
const DRIFT_LEVEL_TIME = [0, 1.0, 2.2];       // seconds of drifting needed for level 0, 1, 2
const DRIFT_BOOST_BONUS = [0, 10, 18];        // extra top speed per level
const DRIFT_BOOST_TIME = [0, 0.9, 1.6];       // seconds per level
const DRIFT_SLIP = 0.4;                       // visual sideways angle (radians)

// Jump
const JUMP_VELOCITY = 11;
const GRAVITY = 32;
const JUMP_COOLDOWN = 0.5;

/**
 * Arcade physics written by hand: one forward speed, one heading (yaw),
 * plus a height for jumping. Cheap on phones and easy to run on a server later.
 * Kart-to-kart collisions arrive in Phase 4, when other karts exist.
 */
export class KartPhysics {
  readonly position = new Vec3();
  yaw = 0;
  speed = 0;
  steer = 0;                // smoothed steering, -1..1
  trackIndex = 0;
  hitWall = false;
  /** True after finishing: the kart no longer bumps into other karts. */
  ghost = false;

  // Jump
  vy = 0;
  airborne = false;
  groundY = 0;              // height of the ground under the kart (ramps)
  onDirt = false;           // true while on the shortcut dirt road
  private jumpCooldown = 0;
  private padCooldown = 0;
  private prevJump = false;

  // Power-up effects
  stun = 0;                 // seconds left of being spun out / zapped
  stunKind: StunKind = 'none';
  spinAngle = 0;            // extra visual rotation while spinning out
  shield = 0;               // seconds of shield left
  magnet = 0;               // seconds of coin magnet left
  private stunTotal = 1;

  // Nitro (0..100)
  nitro = 50;
  nitroActive = false;

  // Drift
  drifting = false;
  driftDir = 0;
  driftTime = 0;
  driftLevel = 0;
  slip = 0;                 // smoothed visual angle, same sign as driftDir

  // Drift boost
  boostTimer = 0;
  private boostBonus = 0;

  private prevHitWall = false;
  private events: KartEvents = { jumped: false, landed: false, wallHit: false, driftBoost: 0 };

  get boosting(): boolean {
    return this.nitroActive || this.boostTimer > 0;
  }

  reset(position: Vec3Like, yaw: number, trackIndex: number): void {
    this.position.copy(position);
    this.yaw = yaw;
    this.speed = 0;
    this.steer = 0;
    this.trackIndex = trackIndex;
    this.hitWall = false;
    this.ghost = false;
    this.prevHitWall = false;
    this.vy = 0;
    this.airborne = false;
    this.groundY = 0;
    this.onDirt = false;
    this.jumpCooldown = 0;
    this.padCooldown = 0;
    this.prevJump = false;
    this.nitro = 50;
    this.nitroActive = false;
    this.stun = 0;
    this.stunKind = 'none';
    this.spinAngle = 0;
    this.shield = 0;
    this.magnet = 0;
    this.drifting = false;
    this.driftDir = 0;
    this.driftTime = 0;
    this.driftLevel = 0;
    this.slip = 0;
    this.boostTimer = 0;
    this.boostBonus = 0;
    this.events = { jumped: false, landed: false, wallHit: false, driftBoost: 0 };
  }

  /** Power-up boost (nitro and lightning items, also used by the drift boost logic). */
  applyBoost(seconds: number, bonus: number, kick: number): void {
    this.boostTimer = Math.max(this.boostTimer, seconds);
    this.boostBonus = Math.max(this.boostBonus, bonus);
    this.speed += kick;
    this.events.driftBoost = Math.max(this.events.driftBoost, 1);
  }

  /** Launches the kart high into the air (Super Jump item). */
  superJump(): void {
    if (this.position.y > this.groundY + 0.05) return;
    this.vy = 17;
    this.events.jumped = true;
  }

  /**
   * A banana or lightning hits this kart. Returns true if a shield soaked it up.
   * 'spin' = spins out, 'zap' = loses speed and control.
   */
  hit(kind: 'spin' | 'zap', seconds: number): boolean {
    if (this.shield > 0) { this.shield = 0; return true; }
    this.stun = seconds;
    this.stunTotal = seconds;
    this.stunKind = kind;
    this.speed *= kind === 'spin' ? 0.45 : 0.6;
    this.endDrift(false);
    return false;
  }

  /** Puts the kart back on the middle of the road, facing the right way (used when stuck). */
  respawn(track: TrackCore): void {
    const i = this.trackIndex;
    const c = track.centers[i];
    const t = track.tangents[i];
    this.position.set(c.x, 0, c.z);
    this.yaw = Math.atan2(t.x, t.z);
    this.speed = 0;
    this.steer = 0;
    this.vy = 0;
    this.groundY = 0;
    this.airborne = false;
    this.onDirt = false;
    this.nitroActive = false;
    this.stun = 0;
    this.stunKind = 'none';
    this.spinAngle = 0;
    this.drifting = false;
    this.driftTime = 0;
    this.driftLevel = 0;
    this.slip = 0;
    this.boostTimer = 0;
    this.boostBonus = 0;
  }

  /**
   * The kart's complete state as plain numbers. Online, the server sends this to the player,
   * who restores it and replays their newest inputs (so mistakes in prediction get fixed).
   */
  exportState(): number[] {
    return [
      this.position.x, this.position.y, this.position.z, this.yaw, this.speed, this.steer, this.trackIndex,
      this.vy, this.groundY, this.nitro, this.nitroActive ? 1 : 0, this.drifting ? 1 : 0, this.driftDir,
      this.driftTime, this.driftLevel, this.slip, this.boostTimer, this.boostBonus, this.jumpCooldown,
      this.padCooldown, this.prevJump ? 1 : 0, this.prevHitWall ? 1 : 0, this.onDirt ? 1 : 0, this.stun,
      this.stunKind === 'spin' ? 1 : this.stunKind === 'zap' ? 2 : 0, this.spinAngle, this.shield, this.magnet,
      this.stunTotal, this.airborne ? 1 : 0, this.hitWall ? 1 : 0, this.ghost ? 1 : 0,
    ];
  }

  importState(a: number[]): void {
    this.position.set(a[0], a[1], a[2]);
    this.yaw = a[3]; this.speed = a[4]; this.steer = a[5]; this.trackIndex = a[6];
    this.vy = a[7]; this.groundY = a[8]; this.nitro = a[9]; this.nitroActive = a[10] === 1;
    this.drifting = a[11] === 1; this.driftDir = a[12]; this.driftTime = a[13]; this.driftLevel = a[14];
    this.slip = a[15]; this.boostTimer = a[16]; this.boostBonus = a[17]; this.jumpCooldown = a[18];
    this.padCooldown = a[19]; this.prevJump = a[20] === 1; this.prevHitWall = a[21] === 1; this.onDirt = a[22] === 1;
    this.stun = a[23]; this.stunKind = a[24] === 1 ? 'spin' : a[24] === 2 ? 'zap' : 'none';
    this.spinAngle = a[25]; this.shield = a[26]; this.magnet = a[27]; this.stunTotal = a[28];
    this.airborne = a[29] === 1; this.hitWall = a[30] === 1; this.ghost = a[31] === 1;
  }

  /** Returns what happened since the last call, then clears it. */
  takeEvents(): KartEvents {
    const e = this.events;
    this.events = { jumped: false, landed: false, wallHit: false, driftBoost: 0 };
    return e;
  }

  step(dt: number, c0: KartControls, track: TrackCore): void {
    // Timers for power-up effects
    this.shield = Math.max(0, this.shield - dt);
    this.magnet = Math.max(0, this.magnet - dt);
    let c = c0;
    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      c = STUN_CONTROLS;                           // no steering, gas or nitro while stunned
      this.speed = approachZero(this.speed, 10 * dt);
      this.spinAngle = this.stunKind === 'spin' ? (1 - this.stun / this.stunTotal) * Math.PI * 4 : 0;
      if (this.stun === 0) { this.stunKind = 'none'; this.spinAngle = 0; }
    }
    const grounded = this.position.y <= this.groundY + 0.001;

    // ---- Nitro ----
    this.nitroActive = c.nitro && !c.autoStop && this.nitro > 0 && this.speed > 4;
    if (this.nitroActive) {
      this.nitro = Math.max(0, this.nitro - NITRO_DRAIN * dt);
    } else if (this.speed > 5) {
      this.nitro = Math.min(100, this.nitro + (this.drifting ? NITRO_REGEN_DRIFT : NITRO_REGEN) * dt);
    }

    // ---- Drift boost timer ----
    if (this.boostTimer > 0) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0) { this.boostTimer = 0; this.boostBonus = 0; }
    }
    const bonus = Math.max(this.nitroActive ? NITRO_BONUS : 0, this.boostTimer > 0 ? this.boostBonus : 0);
    const maxSpeed = (MAX_SPEED + bonus) * (this.onDirt ? DIRT_FACTOR : 1);
    const boosting = this.boosting;

    // ---- Drift start / end ----
    const canDrift = grounded && c.drift && !c.autoStop && this.speed > DRIFT_MIN_SPEED;
    if (!this.drifting) {
      if (canDrift && Math.abs(c.steer) > 0.3) {
        this.drifting = true;
        this.driftDir = Math.sign(c.steer);
        this.driftTime = 0;
        this.driftLevel = 0;
      }
    } else if (!canDrift) {
      this.endDrift(grounded);
    }
    if (this.drifting) {
      this.driftTime += dt;
      this.driftLevel = this.driftTime >= DRIFT_LEVEL_TIME[2] ? 2 : this.driftTime >= DRIFT_LEVEL_TIME[1] ? 1 : 0;
    }

    // ---- Speed ----
    if (c.autoStop) {
      this.speed = approachZero(this.speed, AUTO_STOP_DECEL * dt);
    } else {
      const gas = c.throttle || boosting;
      if (gas && !c.brake) {
        const room = 1 - Math.min(Math.max(this.speed, 0) / maxSpeed, 1);
        this.speed += ACCEL * (boosting ? 1.8 : 1) * (0.15 + 0.85 * room) * dt * (this.speed < 0 ? 2 : 1);
      } else if (c.brake) {
        if (this.speed > 0.5) this.speed -= BRAKE_FORCE * dt;
        else this.speed = Math.max(this.speed - REVERSE_ACCEL * dt, -MAX_REVERSE);
      } else if (grounded) {
        this.speed = approachZero(this.speed, ROLLING_DRAG * dt);
      }
    }
    if (this.speed > maxSpeed) this.speed = Math.max(maxSpeed, this.speed - OVERSPEED_DECEL * dt);

    // ---- Steering ----
    let target = c.autoStop ? 0 : c.steer;
    let turnMult = 1;
    if (this.drifting) {
      // The drift locks the direction; steering only makes the turn tighter or wider.
      const along = Math.max(-1, Math.min(1, c.steer * this.driftDir));
      target = this.driftDir * (0.55 + 0.45 * along);
      turnMult = 1.25;
    }
    this.steer += (target - this.steer) * Math.min(1, 10 * dt);

    const speedAbs = Math.abs(this.speed);
    const lowSpeedGrip = Math.min(speedAbs / 8, 1);
    const highSpeedLoss = 1 - 0.35 * Math.min(speedAbs / MAX_SPEED, 1);
    const direction = this.speed >= 0 ? 1 : -1;
    const airGrip = grounded ? 1 : 0.5;
    this.yaw += this.steer * TURN_RATE * lowSpeedGrip * highSpeedLoss * turnMult * airGrip * direction * dt;

    const slipTarget = this.drifting ? this.driftDir * DRIFT_SLIP : 0;
    this.slip += (slipTarget - this.slip) * Math.min(1, 8 * dt);

    // ---- Move on the ground ----
    this.position.x += Math.sin(this.yaw) * this.speed * dt;
    this.position.z += Math.cos(this.yaw) * this.speed * dt;

    // ---- Where are we on the track? ----
    const q = track.queryNearest(this.position, this.trackIndex);
    this.trackIndex = q.index;
    const gy = track.groundHeight(q.f, q.lateral);

    // ---- Boost pads ----
    this.padCooldown = Math.max(0, this.padCooldown - dt);
    if (grounded && this.padCooldown <= 0 && !c.autoStop && track.onBoostPad(q.f, q.lateral)) {
      this.boostTimer = Math.max(this.boostTimer, PAD_TIME);
      this.boostBonus = Math.max(this.boostBonus, PAD_BONUS);
      this.padCooldown = 0.8;
      this.speed += 6;
      this.events.driftBoost = Math.max(this.events.driftBoost, 1);
    }

    // ---- Jump, ramps and gravity ----
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    if (c.jump && !this.prevJump && grounded && this.jumpCooldown <= 0 && !c.autoStop) {
      this.vy = JUMP_VELOCITY;
      this.jumpCooldown = JUMP_COOLDOWN;
      this.events.jumped = true;
    }
    this.prevJump = c.jump;
    this.vy -= GRAVITY * dt;
    this.position.y += this.vy * dt;
    if (this.position.y <= gy) {
      if (this.vy < -3) this.events.landed = true;
      // Riding up a ramp gives upward speed, so we fly off the end.
      const rise = (gy - this.groundY) / dt;
      this.position.y = gy;
      this.vy = rise > 0 ? rise : 0;
    }
    this.groundY = gy;
    this.airborne = this.position.y > gy + 0.05;

    // ---- Walls (they block even while jumping, so no wall-hopping shortcuts) ----
    this.hitWall = false;
    let onBranch = false;
    const limit = track.halfWidth - KART_HALF_WIDTH;
    if (Math.abs(q.lateral) > limit) {
      const b = track.queryBranch(this.position);
      if (b.dist <= track.branchHalfWidth + 4) {
        // We are on the shortcut: stay inside its narrow corridor.
        onBranch = true;
        const lim2 = track.branchHalfWidth - KART_HALF_WIDTH;
        if (b.dist > lim2) {
          const nx = (b.px - this.position.x) / b.dist;
          const nz = (b.pz - this.position.z) / b.dist;
          const push = b.dist - lim2;
          this.position.x += nx * push;
          this.position.z += nz * push;
          const into = Math.abs(Math.sin(this.yaw) * nx + Math.cos(this.yaw) * nz);
          this.speed *= 1 - 0.18 * into;
          this.hitWall = into > 0.35;
        }
      } else {
        const side = Math.sign(q.lateral);
        const over = Math.abs(q.lateral) - limit;
        this.position.x -= q.right.x * over * side;
        this.position.z -= q.right.z * over * side;
        const into = Math.abs(Math.sin(this.yaw) * q.right.x + Math.cos(this.yaw) * q.right.z);
        this.speed *= 1 - 0.18 * into;
        this.hitWall = into > 0.35;
      }
    }
    this.onDirt = onBranch && Math.abs(q.lateral) > track.halfWidth;

    // ---- Obstacles (you can jump over them) ----
    for (const o of track.obstacles) {
      if (this.position.y >= o.h) continue;
      const dx = this.position.x - o.x;
      const dz = this.position.z - o.z;
      const minD = o.r + KART_RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 0.001;
      const nx = dx / d, nz = dz / d;
      this.position.x = o.x + nx * minD;
      this.position.z = o.z + nz * minD;
      const into = Math.max(0, -(Math.sin(this.yaw) * nx + Math.cos(this.yaw) * nz));
      this.speed *= 1 - 0.4 * into;
      if (into > 0.3) this.hitWall = true;
    }

    if (this.hitWall && !this.prevHitWall && Math.abs(this.speed) > 6) this.events.wallHit = true;
    this.prevHitWall = this.hitWall;
    if (this.hitWall && this.drifting) this.endDrift(false);
  }

  private endDrift(reward: boolean): void {
    if (reward && this.driftLevel > 0) {
      this.boostTimer = DRIFT_BOOST_TIME[this.driftLevel];
      this.boostBonus = DRIFT_BOOST_BONUS[this.driftLevel];
      this.events.driftBoost = this.driftLevel;
    }
    this.drifting = false;
    this.driftTime = 0;
    this.driftLevel = 0;
  }
}

function approachZero(value: number, amount: number): number {
  if (value > 0) return Math.max(0, value - amount);
  if (value < 0) return Math.min(0, value + amount);
  return 0;
}
