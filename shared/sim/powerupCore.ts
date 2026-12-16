import type { TrackCore } from './trackCore';
import type { KartPhysics } from './kartPhysics';

export type PowerUpType = 'nitro' | 'shield' | 'banana' | 'magnet' | 'superjump' | 'lightning';

export const POWERUPS: Record<PowerUpType, { name: string; icon: string }> = {
  nitro: { name: 'Nitro Boost', icon: '🚀' },
  shield: { name: 'Shield', icon: '🛡️' },
  banana: { name: 'Banana Trap', icon: '🍌' },
  magnet: { name: 'Coin Magnet', icon: '🧲' },
  superjump: { name: 'Super Jump', icon: '⬆️' },
  lightning: { name: 'Lightning Boost', icon: '⚡' },
};

/** Something that happened this step (the game turns these into sounds and messages). */
export interface PUEvent {
  kind: 'pickup' | 'use' | 'trapHit' | 'zap' | 'shieldPop' | 'coin';
  racer: number;
  item?: PowerUpType;
}

/*
  Balance (everything in one place):
  - nitro:      2.0 s boost, +18 top speed
  - lightning:  3.0 s boost, +22 top speed, and zaps the racer just ahead (1.3 s, no control). Never given to the leader.
  - shield:     lasts 7 s, soaks up ONE banana or zap
  - banana:     dropped behind you; spins out whoever hits it (1.1 s). Armed 0.7 s after dropping. Max 8 on the track.
  - magnet:     9 s, pulls coins from 15 units away
  - superjump:  one big jump (about 4.5 units high)
  Item boxes come back after 6 s. Racers further back get stronger items.
*/
const NITRO = { time: 2.0, bonus: 18, kick: 6 };
const LIGHTNING = { time: 3.0, bonus: 22, kick: 8, zap: 1.3 };
const SHIELD_TIME = 7;
const MAGNET_TIME = 9;
const SPIN_TIME = 1.1;
const BOX_RADIUS = 2.7;
const BOX_RESPAWN = 6;
const COIN_RADIUS = 2.2;
const COIN_RESPAWN = 18;
const MAGNET_RANGE = 15;
const BANANA_ARM = 0.7;
const BANANA_LIFE = 45;
const BANANA_RADIUS = 1.7;
const MAX_BANANAS = 8;
const USE_COOLDOWN = 0.5;
const BOX_LATS = [-4.5, 0, 4.5];

export interface Box { x: number; z: number; active: boolean; timer: number; phase: number }
export interface Coin { x: number; z: number; hx: number; hz: number; active: boolean; timer: number; phase: number }
export interface Banana { x: number; z: number; f: number; lat: number; age: number; owner: number }
interface RacerItems { item: PowerUpType | null; cooldown: number; coins: number; hold: number; delay: number }

/**
 * Item boxes, coins, bananas and the six power-ups.
 * All rules live here (not in the drawing code), so the server can run the same logic online.
 */
export class PowerUpCore {
    /** Bananas in road coordinates, so CPU drivers can steer around them. */
  readonly hazards: { f: number; lat: number }[] = [];
  aiSkill = 1;                      // bigger = CPU racers wait longer before using items

  private events: PUEvent[] = [];
  protected state: RacerItems[] = [];
  boxes: Box[] = [];
  coins: Coin[] = [];
  bananas: Banana[] = [];
  protected time = 0;

  constructor(protected readonly track: TrackCore, private readonly rnd: () => number = Math.random) {
    const n = track.sampleCount;

    // ---- item boxes ----
    for (const f of track.def.items) {
      const i = Math.round(f * n) % n;
      for (const lat of BOX_LATS) {
        const p = track.centers[i].clone().addScaledVector(track.rights[i], lat);
        this.boxes.push({ x: p.x, z: p.z, active: true, timer: 0, phase: this.rnd() * 6.28 });
      }
    }

    // ---- coins: short lines that weave along the road, away from ramps, obstacles, pads and item boxes ----
    const blockers = [
      ...track.def.ramps.map((r) => r.at), ...track.def.obstacles.map((o) => o.at),
      ...track.def.pads.map((p) => p.at), ...track.def.items,
    ];
    const blocked = (f: number): boolean => blockers.some((a) => a > f - 0.008 && a < f + 0.02);
    const z = track.shortcutZone;
    for (let k = 0; k < 47; k++) {
      const f = 0.03 + k * 0.02;
      if (f > 0.97 || blocked(f)) continue;
      const lat = 3.5 * Math.sin(k * 1.9);
      for (let j = 0; j < 4; j++) {
        const i = Math.round(f * n + j * 2) % n;
        if (i >= z.a - 4 && i <= z.b + 4) continue;       // keep the shortcut mouth clear
        const p = track.centers[i].clone().addScaledVector(track.rights[i], lat);
        this.coins.push({ x: p.x, z: p.z, hx: p.x, hz: p.z, active: true, timer: 0, phase: this.rnd() * 6.28 });
      }
    }
  }

  // ------------------------------------------------------------------ public API

  reset(racerCount: number): void {
    this.state = Array.from({ length: racerCount }, () => ({ item: null, cooldown: 0, coins: 0, hold: 0, delay: 2 }));
    this.boxes.forEach((b) => { b.active = true; b.timer = 0; });
    this.coins.forEach((c) => { c.active = true; c.timer = 0; c.x = c.hx; c.z = c.hz; });
    this.bananas.length = 0;
    this.hazards.length = 0;
    this.events.length = 0;
  }

  item(racer: number): PowerUpType | null { return this.state[racer]?.item ?? null; }
  coinCount(racer: number): number { return this.state[racer]?.coins ?? 0; }

  takeEvents(): PUEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** Runs once per physics step. `order` = racer numbers sorted by place (1st first). */
  update(dt: number, karts: KartPhysics[], order: number[]): void {
    this.time += dt;
    const total = karts.length;

    for (const b of this.boxes) if (!b.active && (b.timer -= dt) <= 0) b.active = true;
    for (const c of this.coins) if (!c.active && (c.timer -= dt) <= 0) { c.active = true; c.x = c.hx; c.z = c.hz; }
    for (let k = this.bananas.length - 1; k >= 0; k--) {
      this.bananas[k].age += dt;
      if (this.bananas[k].age > BANANA_LIFE) this.removeBanana(k);
    }

    for (let i = 0; i < total; i++) {
      const kart = karts[i];
      const st = this.state[i];
      if (!st || kart.ghost) continue;
      st.cooldown = Math.max(0, st.cooldown - dt);
      const px = kart.position.x, pz = kart.position.z;

      // Item boxes (only if the hands are empty)
      if (st.item === null) {
        for (const b of this.boxes) {
          if (!b.active) continue;
          const dx = b.x - px, dz = b.z - pz;
          if (dx * dx + dz * dz < BOX_RADIUS * BOX_RADIUS) {
            b.active = false;
            b.timer = BOX_RESPAWN;
            const place = order.indexOf(i);
            st.item = this.roll(place < 0 ? i : place, total);
            st.hold = 0;
            st.delay = (1.2 + this.rnd() * 2.5) * this.aiSkill;
            this.events.push({ kind: 'pickup', racer: i, item: st.item });
            break;
          }
        }
      }

      // Coins (the magnet pulls them in)
      const magnet = kart.magnet > 0;
      for (const c of this.coins) {
        if (!c.active) continue;
        let dx = px - c.x, dz = pz - c.z;
        let d2 = dx * dx + dz * dz;
        if (magnet && d2 < MAGNET_RANGE * MAGNET_RANGE) {
          const d = Math.sqrt(d2) || 1;
          const step = Math.min(d, 45 * dt);
          c.x += (dx / d) * step; c.z += (dz / d) * step;
          dx = px - c.x; dz = pz - c.z; d2 = dx * dx + dz * dz;
        }
        if (d2 < COIN_RADIUS * COIN_RADIUS) {
          c.active = false;
          c.timer = COIN_RESPAWN;
          st.coins++;
          this.events.push({ kind: 'coin', racer: i });
        }
      }

      // Banana traps
      if (kart.position.y < 0.9) {
        for (let k = this.bananas.length - 1; k >= 0; k--) {
          const b = this.bananas[k];
          if (b.owner === i && b.age < BANANA_ARM) continue;
          const dx = b.x - px, dz = b.z - pz;
          if (dx * dx + dz * dz < BANANA_RADIUS * BANANA_RADIUS) {
            const absorbed = kart.hit('spin', SPIN_TIME);
            this.events.push({ kind: absorbed ? 'shieldPop' : 'trapHit', racer: i });
            this.removeBanana(k);
          }
        }
      }
    }

    // hazards list for the CPU drivers
    this.hazards.length = this.bananas.length;
    this.bananas.forEach((b, k) => { this.hazards[k] = { f: b.f, lat: b.lat }; });
  }

  /** Uses the racer's item (the player's button, or the CPU deciding). */
  use(i: number, karts: KartPhysics[], order: number[]): void {
    const st = this.state[i];
    const kart = karts[i];
    if (!st || !st.item || st.cooldown > 0 || kart.stun > 0) return;
    const item = st.item;
    st.item = null;
    st.cooldown = USE_COOLDOWN;
    this.events.push({ kind: 'use', racer: i, item });

    switch (item) {
      case 'nitro':
        kart.applyBoost(NITRO.time, NITRO.bonus, NITRO.kick);
        break;
      case 'shield':
        kart.shield = SHIELD_TIME;
        break;
      case 'magnet':
        kart.magnet = MAGNET_TIME;
        break;
      case 'superjump':
        kart.superJump();
        break;
      case 'banana':
        this.dropBanana(i, kart);
        break;
      case 'lightning': {
        kart.applyBoost(LIGHTNING.time, LIGHTNING.bonus, LIGHTNING.kick);
        const place = order.indexOf(i);
        if (place > 0) {
          const target = order[place - 1];
          const tk = karts[target];
          if (tk && !tk.ghost) {
            const absorbed = tk.hit('zap', LIGHTNING.zap);
            this.events.push({ kind: absorbed ? 'shieldPop' : 'zap', racer: target });
          }
        }
        break;
      }
    }
  }

  /** CPU racers decide when to use what they are holding. */
  aiThink(i: number, dt: number, karts: KartPhysics[], order: number[], straight: boolean, hazardAhead: boolean): void {
    const st = this.state[i];
    if (!st || !st.item) return;
    st.hold += dt;
    const kart = karts[i];
    if (st.hold < st.delay || st.cooldown > 0 || kart.stun > 0 || kart.airborne) return;
    const n = this.track.sampleCount;
    let use = false;
    switch (st.item) {
      case 'nitro': use = straight || st.hold > 9; break;
      case 'lightning': use = straight || st.hold > 9; break;
      case 'shield': use = this.rnd() < 0.02 || st.hold > 5; break;
      case 'magnet': use = true; break;
      case 'superjump': use = hazardAhead || st.hold > 8; break;
      case 'banana': {
        // drop it when someone is chasing closely behind
        for (let j = 0; j < karts.length && !use; j++) {
          if (j === i || karts[j].ghost) continue;
          const diff = (karts[j].trackIndex - kart.trackIndex + n) % n;
          const behind = (n - diff) * this.track.spacing;
          if (diff > n / 2 && behind < 22) use = true;
        }
        if (st.hold > 7) use = true;
        break;
      }
    }
    if (use) this.use(i, karts, order);
  }



  // ------------------------------------------------------------------ internals

  private removeBanana(index: number): void {
    this.bananas.splice(index, 1);
  }

  private dropBanana(i: number, kart: KartPhysics): void {
    const x = kart.position.x - Math.sin(kart.yaw) * 3.6;
    const z = kart.position.z - Math.cos(kart.yaw) * 3.6;
    const q = this.track.queryNearest(kart.position, kart.trackIndex);
    this.bananas.push({ x, z, f: q.index, lat: q.lateral, age: 0, owner: i });
    if (this.bananas.length > MAX_BANANAS) this.bananas.shift();
  }

  /** Picks an item. Racers further back get stronger items. */
  private roll(place: number, total: number): PowerUpType {
    const p = total > 1 ? place / (total - 1) : 0.5;     // 0 = leading, 1 = last
    const w: [PowerUpType, number][] = [
      ['banana', 30 * (1 - p) + 10],
      ['shield', 20 * (1 - p) + 8],
      ['magnet', 14],
      ['nitro', 12 + 18 * p],
      ['superjump', 8 + 8 * p],
      ['lightning', place > 0 && p > 0.3 ? 4 + 22 * p : total === 1 ? 0 : 0],
    ];
    const sum = w.reduce((a, [, v]) => a + v, 0);
    let r = this.rnd() * sum;
    for (const [type, v] of w) {
      if ((r -= v) <= 0) return type;
    }
    return 'banana';
  }


  // ------------------------------------------------------------------ for online snapshots

  /** Which item boxes are available right now (one bit each). */
  boxMask(): number {
    let m = 0;
    this.boxes.forEach((b, i) => { if (b.active) m |= 1 << i; });
    return m;
  }

  /** Which coins are available right now (30 coins per number). */
  coinMask(): number[] {
    const out: number[] = [];
    for (let w = 0; w * 30 < this.coins.length; w++) {
      let m = 0;
      for (let b = 0; b < 30; b++) { const c = this.coins[w * 30 + b]; if (c && c.active) m |= 1 << b; }
      out.push(m);
    }
    return out;
  }

  /** Banana peels as [x, z, owner] with centimetre precision. */
  bananaList(): number[][] {
    return this.bananas.map((b) => [Math.round(b.x * 100) / 100, Math.round(b.z * 100) / 100, b.owner]);
  }

  /** On a client: show what the server says. (Online races do not run these rules in the browser.) */
  applyState(boxMask: number, coinMask: number[], bananas: number[][]): void {
    this.boxes.forEach((b, i) => { b.active = ((boxMask >> i) & 1) === 1; });
    this.coins.forEach((c, i) => { c.active = (((coinMask[Math.floor(i / 30)] ?? 0) >> (i % 30)) & 1) === 1; c.x = c.hx; c.z = c.hz; });
    this.bananas = bananas.map((b) => ({ x: b[0], z: b[1], f: 0, lat: 0, age: 99, owner: b[2] }));
  }

  /** On a client: remember what the server says about a racer's item and coins (for the HUD). */
  setRacerView(racer: number, item: PowerUpType | null, coins: number): void {
    while (this.state.length <= racer) this.state.push({ item: null, cooldown: 0, coins: 0, hold: 0, delay: 2 });
    this.state[racer].item = item;
    this.state[racer].coins = coins;
  }
}

export const ITEM_ORDER: PowerUpType[] = ['nitro', 'shield', 'banana', 'magnet', 'superjump', 'lightning'];
export const itemCode = (t: PowerUpType | null): number => (t === null ? 0 : ITEM_ORDER.indexOf(t) + 1);
export const itemFromCode = (c: number): PowerUpType | null => (c > 0 ? ITEM_ORDER[c - 1] ?? null : null);
