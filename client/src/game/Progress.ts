import { KART_DESIGNS, PAINTS } from './KartModel';
import { FLAMES } from './Flames';
import { mulberry32 } from '../utils/format';

/**
 * The player's guest profile: coins, XP, level, unlocked karts and paints, statistics and best laps.
 * It is saved in THIS browser (localStorage). That is simple and free, but it also means it is not
 * protected: it only affects what you own on your own device, never race results.
 */

export type RaceMode = 'quick' | 'trial' | 'champ' | 'online';

export interface Stats {
  races: number;
  wins: number;
  podiums: number;
  coinsEarned: number;
  cups: number;            // championships won
  online: number;          // online races finished
  dailyDone: number;       // daily challenges completed, ever
  bestLaps: Record<string, number>;   // track index -> seconds
}

/** Today's three challenges and your progress on them. */
export interface DailyState {
  day: string;             // local date, like 2026-12-16
  picks: string[];         // challenge ids; 'track:N' = finish a race on track N
  progress: number[];
  done: boolean[];
  bonus: boolean;          // the all-three bonus has been paid
}

export interface Streak { last: string; count: number }

export interface ProfileData {
  v: 1;
  coins: number;
  xp: number;
  karts: number[];         // owned kart numbers
  paints: number[];        // owned paint numbers
  kart: number;            // selected
  paint: number;
  flames: number[];        // owned nitro flame styles
  flame: number;           // selected
  stats: Stats;
  daily: DailyState;
  streak: Streak;
  badges: string[];        // ids of the badges you have earned
}

export interface RewardInput {
  mode: RaceMode;
  place: number;           // 1 = first
  racers: number;          // everyone in the race
  coinsCollected: number;  // coins picked up on the track
  laps: number;
  bestLap: number | null;  // seconds
  track: number;
  cupPlace?: number;       // championship only: final cup position, on the last race
}

export interface Reward {
  xp: number;
  coins: number;
  collected: number;
  bonus: number;
  levelBefore: number;
  levelAfter: number;
  record: boolean;         // new best lap on this track
  unlocked: string[];      // karts/paints you can now afford with your new level
  notes: string[];
  daily: { text: string; coins: number; xp: number }[];     // daily challenges completed by this race (rewards already paid)
  badges: { icon: string; name: string; coins: number }[];  // badges earned by this race
  streak: number;          // days in a row with a finished race
  streakBonus: number;     // coins for that streak (already paid)
  extraCoins: number;      // daily + streak + badge coins, included in `coins`
}

// ---------------------------------------------------------------- daily challenges

/** What one finished race looks like to a challenge. */
export interface RaceFacts {
  mode: RaceMode; place: number; racers: number; coinsCollected: number; laps: number; track: number; record: boolean;
}
export interface DailyDef {
  id: string; tier: 'easy' | 'medium' | 'hard'; icon: string; text: string; target: number;
  gain: (f: RaceFacts) => number;     // how much one finished race adds to the progress
}
const isRace = (f: RaceFacts) => f.mode !== 'trial' && f.racers >= 2;
const TIER_REWARD = { easy: { coins: 30, xp: 20 }, medium: { coins: 60, xp: 40 }, hard: { coins: 100, xp: 70 } } as const;
export const DAILY_BONUS = { coins: 100, xp: 50 };

/** The challenge pool. {track} in the text is replaced with the track name when it is shown. */
export const DAILY_POOL: DailyDef[] = [
  { id: 'races3', tier: 'easy', icon: '🏁', text: 'Finish 3 races', target: 3, gain: () => 1 },
  { id: 'coins30', tier: 'easy', icon: '🪙', text: 'Collect 30 coins', target: 30, gain: (f) => f.coinsCollected },
  { id: 'laps6', tier: 'easy', icon: '🔁', text: 'Drive 6 laps', target: 6, gain: (f) => f.laps },
  { id: 'track', tier: 'easy', icon: '🗺️', text: 'Finish a race on {track}', target: 1, gain: () => 1 },   // the real id is track:N
  { id: 'win1', tier: 'medium', icon: '🥇', text: 'Win a race against 2 or more karts', target: 1, gain: (f) => (isRace(f) && f.racers >= 3 && f.place === 1 ? 1 : 0) },
  { id: 'podium2', tier: 'medium', icon: '🏅', text: 'Finish on the podium 2 times (4+ karts)', target: 2, gain: (f) => (isRace(f) && f.racers >= 4 && f.place <= 3 ? 1 : 0) },
  { id: 'trial', tier: 'medium', icon: '⏱️', text: 'Finish a Time Trial', target: 1, gain: (f) => (f.mode === 'trial' ? 1 : 0) },
  { id: 'online1', tier: 'medium', icon: '🌐', text: 'Finish an online race', target: 1, gain: (f) => (f.mode === 'online' ? 1 : 0) },
  { id: 'champ1', tier: 'medium', icon: '🏆', text: 'Finish a Championship race', target: 1, gain: (f) => (f.mode === 'champ' ? 1 : 0) },
  { id: 'win2', tier: 'hard', icon: '🥇', text: 'Win 2 races (3+ karts)', target: 2, gain: (f) => (isRace(f) && f.racers >= 3 && f.place === 1 ? 1 : 0) },
  { id: 'coins100', tier: 'hard', icon: '💰', text: 'Collect 100 coins', target: 100, gain: (f) => f.coinsCollected },
  { id: 'record', tier: 'hard', icon: '⚡', text: 'Beat your best lap time on any track', target: 1, gain: (f) => (f.record ? 1 : 0) },
  { id: 'bigwin', tier: 'hard', icon: '👑', text: 'Win a race against 6 or more karts', target: 1, gain: (f) => (isRace(f) && f.racers >= 7 && f.place === 1 ? 1 : 0) },
  { id: 'races8', tier: 'hard', icon: '🏎️', text: 'Finish 8 races', target: 8, gain: () => 1 },
];

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const yesterdayKey = (d: Date): string => dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
const hashString = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** Everyone gets the same three challenges on the same day: one easy, one medium, one hard. */
export function pickDaily(day: string): string[] {
  const rand = mulberry32(hashString('ckb-daily-' + day));
  const pick = (tier: DailyDef['tier']): DailyDef => { const l = DAILY_POOL.filter((d) => d.tier === tier); return l[Math.floor(rand() * l.length) % l.length]; };
  const easy = pick('easy');
  const id = easy.id === 'track' ? `track:${Math.floor(rand() * 5)}` : easy.id;
  return [id, pick('medium').id, pick('hard').id];
}

export function dailyDef(id: string): { def: DailyDef; track?: number } {
  if (id.startsWith('track:')) return { def: DAILY_POOL.find((d) => d.id === 'track')!, track: Number(id.slice(6)) };
  return { def: DAILY_POOL.find((d) => d.id === id) ?? DAILY_POOL[0] };
}

/** What the daily screen shows for one challenge. */
export interface DailyView { id: string; icon: string; text: string; target: number; progress: number; done: boolean; coins: number; xp: number; track?: number }

// ---------------------------------------------------------------- badges

export interface BadgeDef { id: string; icon: string; name: string; how: string; coins: number; test: (d: ProfileData, level: number) => boolean }
export const BADGES: BadgeDef[] = [
  { id: 'finish', icon: '🏁', name: 'First Finish', how: 'Finish a race', coins: 20, test: (d) => d.stats.races >= 1 },
  { id: 'win', icon: '🥇', name: 'First Win', how: 'Win a race', coins: 50, test: (d) => d.stats.wins >= 1 },
  { id: 'podium10', icon: '🏅', name: 'Podium Regular', how: 'Finish on the podium 10 times', coins: 100, test: (d) => d.stats.podiums >= 10 },
  { id: 'races25', icon: '🛣️', name: 'Road Warrior', how: 'Finish 25 races', coins: 100, test: (d) => d.stats.races >= 25 },
  { id: 'races100', icon: '🏎️', name: 'Veteran', how: 'Finish 100 races', coins: 300, test: (d) => d.stats.races >= 100 },
  { id: 'cup', icon: '🏆', name: 'Cup Champion', how: 'Win a Championship', coins: 150, test: (d) => d.stats.cups >= 1 },
  { id: 'coins1000', icon: '🪙', name: 'Coin Collector', how: 'Earn 1000 coins from races', coins: 100, test: (d) => d.stats.coinsEarned >= 1000 },
  { id: 'records3', icon: '⏱️', name: 'Record Setter', how: 'Set best laps on 3 tracks', coins: 100, test: (d) => Object.keys(d.stats.bestLaps).length >= 3 },
  { id: 'records5', icon: '🗺️', name: 'World Tour', how: 'Set best laps on all 5 tracks', coins: 200, test: (d) => Object.keys(d.stats.bestLaps).length >= 5 },
  { id: 'karts5', icon: '🛠️', name: 'Garage Owner', how: 'Own 5 karts', coins: 100, test: (d) => d.karts.length >= 5 },
  { id: 'paints5', icon: '🎨', name: 'Painter', how: 'Own 5 paint jobs', coins: 100, test: (d) => d.paints.length >= 5 },
  { id: 'level10', icon: '⭐', name: 'Level 10', how: 'Reach level 10', coins: 200, test: (_d, l) => l >= 10 },
  { id: 'daily10', icon: '📅', name: 'Daily Dedication', how: 'Complete 10 daily challenges', coins: 100, test: (d) => d.stats.dailyDone >= 10 },
  { id: 'streak5', icon: '🔥', name: 'On a Roll', how: 'Race 5 days in a row', coins: 100, test: (d) => d.streak.count >= 5 },
  { id: 'flames4', icon: '🔥', name: 'Pyromaniac', how: 'Own 4 nitro flame styles', coins: 100, test: (d) => d.flames.length >= 4 },
  { id: 'dread', icon: '👑', name: 'Dread Lord', how: 'Own the Dreadcrown kart', coins: 400, test: (d) => d.karts.includes(KART_DESIGNS.findIndex((k) => k.style === 'dreadcrown')) },
  { id: 'online5', icon: '🌐', name: 'Team Player', how: 'Finish 5 online races', coins: 100, test: (d) => d.stats.online >= 5 },
];

/** XP needed to go from level L to level L+1. */
export const xpForLevel = (level: number): number => 100 + 50 * (level - 1);
export const MAX_LEVEL = 30;

/** Total XP -> { level, into (xp inside this level), need (xp for the next level) } */
export function levelFromXp(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let left = Math.max(0, Math.floor(xp));
  while (level < MAX_LEVEL && left >= xpForLevel(level)) { left -= xpForLevel(level); level++; }
  return { level, into: left, need: level >= MAX_LEVEL ? 0 : xpForLevel(level) };
}

const KEY = 'ckb.profile.v1';
const FREE_KARTS = KART_DESIGNS.map((d, i) => (d.cost === 0 ? i : -1)).filter((i) => i >= 0);
const FREE_FLAMES = FLAMES.map((f, i) => (f.cost === 0 ? i : -1)).filter((i) => i >= 0);
const FREE_PAINTS = PAINTS.map((p, i) => (p.cost === 0 ? i : -1)).filter((i) => i >= 0);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Where points go in a championship race (1st, 2nd, ...). */
export const CUP_POINTS = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1, 0, 0];

export class Profile {
  data: ProfileData;
  /** Badges earned since the screen last asked (so it can show a message). */
  newBadges: BadgeDef[] = [];
  /** Track names for challenge texts (the game fills this in). */
  trackNames: string[] = [];

  /** `clock` can be replaced in tests so dates are predictable. */
  constructor(private readonly store: Pick<Storage, 'getItem' | 'setItem'> | null = Profile.defaultStore(), private readonly clock: () => Date = () => new Date()) {
    this.data = this.load();
    this.ensureDay();
  }

  private static defaultStore(): Storage | null {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
  }

  private fresh(): ProfileData {
    return {
      v: 1, coins: 0, xp: 0, karts: [...FREE_KARTS], paints: [...FREE_PAINTS], flames: [...FREE_FLAMES], kart: 0, paint: 0, flame: 0,
      stats: { races: 0, wins: 0, podiums: 0, coinsEarned: 0, cups: 0, online: 0, dailyDone: 0, bestLaps: {} },
      daily: { day: '', picks: [], progress: [], done: [], bonus: false }, streak: { last: '', count: 0 }, badges: [],
    };
  }

  /** Reads the saved profile and repairs anything odd, so a bad save can never crash the game. */
  private load(): ProfileData {
    const d = this.fresh();
    let raw: string | null = null;
    try { raw = this.store?.getItem(KEY) ?? null; } catch { /* storage blocked */ }
    if (raw) {
      try {
        const o = JSON.parse(raw) as Partial<ProfileData>;
        d.coins = Math.max(0, Math.floor(num(o.coins)));
        d.xp = Math.max(0, Math.floor(num(o.xp)));
        const karts = Array.isArray(o.karts) ? o.karts.filter((k) => Number.isInteger(k) && k >= 0 && k < KART_DESIGNS.length) : [];
        const paints = Array.isArray(o.paints) ? o.paints.filter((p) => Number.isInteger(p) && p >= 0 && p < PAINTS.length) : [];
        d.karts = [...new Set([...FREE_KARTS, ...karts])].sort((a, b) => a - b);
        d.paints = [...new Set([...FREE_PAINTS, ...paints])].sort((a, b) => a - b);
        const flames = Array.isArray(o.flames) ? o.flames.filter((f) => Number.isInteger(f) && f >= 0 && f < FLAMES.length) : [];
        d.flames = [...new Set([...FREE_FLAMES, ...flames])].sort((a, b) => a - b);
        d.flame = d.flames.includes(num(o.flame)) ? num(o.flame) : 0;
        d.kart = d.karts.includes(num(o.kart)) ? num(o.kart) : 0;
        d.paint = d.paints.includes(num(o.paint)) ? num(o.paint) : 0;
        const s = o.stats ?? ({} as Partial<Stats>);
        d.stats = {
          races: Math.max(0, Math.floor(num(s.races))), wins: Math.max(0, Math.floor(num(s.wins))),
          podiums: Math.max(0, Math.floor(num(s.podiums))), coinsEarned: Math.max(0, Math.floor(num(s.coinsEarned))),
          cups: Math.max(0, Math.floor(num(s.cups))), online: Math.max(0, Math.floor(num(s.online))),
          dailyDone: Math.max(0, Math.floor(num(s.dailyDone))), bestLaps: {},
        };
        for (const [k, v] of Object.entries(s.bestLaps ?? {})) if (num(v) > 5 && num(v) < 3600) d.stats.bestLaps[k] = num(v);
        const dl = (o.daily ?? {}) as Partial<DailyState>;
        if (typeof dl.day === 'string' && Array.isArray(dl.picks) && dl.picks.length === 3 && dl.picks.every((p) => typeof p === 'string' && DAILY_POOL.some((x) => p === x.id || p.startsWith('track:')))) {
          d.daily = {
            day: dl.day, picks: dl.picks.map(String),
            progress: [0, 1, 2].map((i) => Math.max(0, Math.floor(num(dl.progress?.[i])))),
            done: [0, 1, 2].map((i) => dl.done?.[i] === true), bonus: dl.bonus === true,
          };
        }
        const st = (o.streak ?? {}) as Partial<Streak>;
        d.streak = { last: typeof st.last === 'string' ? st.last : '', count: Math.max(0, Math.floor(num(st.count))) };
        d.badges = Array.isArray(o.badges) ? o.badges.filter((b): b is string => typeof b === 'string' && BADGES.some((x) => x.id === b)) : [];
      } catch { /* ignore a damaged save and start fresh */ }
    } else {
      // First run with this version: carry over what the earlier phases saved.
      try {
        d.coins = Math.max(0, Math.floor(num(Number(this.store?.getItem('ckb.coins')))));
      } catch { /* ignore */ }
    }
    return d;
  }

  save(): void {
    try { this.store?.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage may be full or blocked */ }
  }

  // ---------------------------------------------------------------- read helpers
  get level(): number { return levelFromXp(this.data.xp).level; }
  get coins(): number { return this.data.coins; }
  ownsKart(i: number): boolean { return this.data.karts.includes(i); }
  ownsPaint(i: number): boolean { return this.data.paints.includes(i); }
  bestLap(track: number): number | null { return this.data.stats.bestLaps[String(track)] ?? null; }

  /** 'owned', 'buy' (you can afford it now), 'coins' (level ok, not enough coins) or 'level' (level too low). */
  kartState(i: number): 'owned' | 'buy' | 'coins' | 'level' {
    if (this.ownsKart(i)) return 'owned';
    const d = KART_DESIGNS[i];
    if (this.level < d.level) return 'level';
    return this.coins >= d.cost ? 'buy' : 'coins';
  }
  flameState(i: number): 'owned' | 'buy' | 'coins' | 'level' {
    if (this.ownsFlame(i)) return 'owned';
    const f = FLAMES[i];
    if (this.level < f.level) return 'level';
    return this.coins >= f.cost ? 'buy' : 'coins';
  }
  ownsFlame(i: number): boolean { return this.data.flames.includes(i); }
  paintState(i: number): 'owned' | 'buy' | 'coins' | 'level' {
    if (this.ownsPaint(i)) return 'owned';
    const p = PAINTS[i];
    if (this.level < p.level) return 'level';
    return this.coins >= p.cost ? 'buy' : 'coins';
  }

  // ---------------------------------------------------------------- changes
  selectLook(kart: number, paint: number, flame: number = this.data.flame): boolean {
    if (!this.ownsKart(kart) || !this.ownsPaint(paint) || !this.ownsFlame(flame)) return false;
    this.data.kart = kart;
    this.data.paint = paint;
    this.data.flame = flame;
    this.save();
    return true;
  }

  buyKart(i: number): boolean {
    if (this.kartState(i) !== 'buy') return false;
    this.data.coins -= KART_DESIGNS[i].cost;
    this.data.karts.push(i);
    this.data.karts.sort((a, b) => a - b);
    this.checkBadges();
    this.save();
    return true;
  }

  buyFlame(i: number): boolean {
    if (this.flameState(i) !== 'buy') return false;
    this.data.coins -= FLAMES[i].cost;
    this.data.flames.push(i);
    this.data.flames.sort((a, b) => a - b);
    this.checkBadges();
    this.save();
    return true;
  }

  buyPaint(i: number): boolean {
    if (this.paintState(i) !== 'buy') return false;
    this.data.coins -= PAINTS[i].cost;
    this.data.paints.push(i);
    this.data.paints.sort((a, b) => a - b);
    this.checkBadges();
    this.save();
    return true;
  }

  reset(): void {
    this.data = this.fresh();
    this.save();
  }

  // ---------------------------------------------------------------- daily challenges, streak, badges

  /** Starts a new set of challenges when the date changes. */
  private ensureDay(): void {
    const today = dayKey(this.clock());
    if (this.data.daily.day === today && this.data.daily.picks.length === 3) return;
    this.data.daily = { day: today, picks: pickDaily(today), progress: [0, 0, 0], done: [false, false, false], bonus: false };
    this.save();
  }

  /** Today's challenges, for the daily screen. */
  dailyView(): DailyView[] {
    this.ensureDay();
    const d = this.data.daily;
    return d.picks.map((id, i) => {
      const { def, track } = dailyDef(id);
      return { id, icon: def.icon, text: def.text, target: def.target, progress: Math.min(def.target, d.progress[i]), done: d.done[i], ...TIER_REWARD[def.tier], track };
    });
  }

  /** Days in a row with a finished race, or 0 if the streak has already been broken. */
  streakAlive(): number {
    const now = this.clock(), last = this.data.streak.last;
    return last === dayKey(now) || last === yesterdayKey(now) ? this.data.streak.count : 0;
  }

  /** Hours and minutes until new challenges appear (local midnight). */
  timeToReset(): { hours: number; minutes: number } {
    const now = this.clock();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const mins = Math.max(0, Math.round((next.getTime() - now.getTime()) / 60000));
    return { hours: Math.floor(mins / 60), minutes: mins % 60 };
  }

  /** Checks every badge and pays the coins for new ones. */
  checkBadges(): BadgeDef[] {
    const got: BadgeDef[] = [];
    for (const b of BADGES) {
      if (this.data.badges.includes(b.id) || !b.test(this.data, this.level)) continue;
      this.data.badges.push(b.id);
      this.data.coins += b.coins;
      got.push(b);
    }
    this.newBadges.push(...got);
    return got;
  }

  takeNewBadges(): BadgeDef[] { const n = this.newBadges; this.newBadges = []; return n; }

  /** Works out and stores the XP and coins for one finished race. */
  award(r: RewardInput): Reward {
    const before = this.level;
    const others = Math.max(0, r.racers - 1);
    const place = Math.max(1, Math.min(r.racers, r.place));
    let xp = 0, bonus = 0;
    const notes: string[] = [];

    if (r.mode === 'trial') {
      xp = 30; bonus = 10;
    } else if (others === 0) {
      xp = 15; bonus = 0;                              // racing nobody earns very little, so it cannot be farmed
      notes.push('Add CPU racers to earn more.');
    } else {
      const scale = Math.min(1, others / 5);          // a bigger field is worth more, up to 6 racers
      xp = Math.round((30 + 8 * (r.racers - place)) * (0.5 + 0.5 * scale)) + (place === 1 ? 20 : 0);
      const placeCoins = place === 1 ? 40 : place === 2 ? 25 : place === 3 ? 15 : 5;
      bonus = Math.round(placeCoins * scale);
    }
    if (r.mode === 'champ' && r.cupPlace !== undefined) {
      const cupXp = r.cupPlace === 1 ? 150 : r.cupPlace === 2 ? 100 : r.cupPlace === 3 ? 70 : 30;
      const cupCoins = r.cupPlace === 1 ? 200 : r.cupPlace === 2 ? 120 : r.cupPlace === 3 ? 80 : 20;
      xp += cupXp; bonus += cupCoins;
      notes.push(r.cupPlace === 1 ? 'Championship won! 🏆' : `Championship finished: place ${r.cupPlace}.`);
    }

    let record = false;
    if (r.bestLap !== null && r.bestLap > 5) {
      const old = this.bestLap(r.track);
      if (old === null || r.bestLap < old - 0.0005) {
        this.data.stats.bestLaps[String(r.track)] = Math.round(r.bestLap * 1000) / 1000;
        record = old !== null;
        if (old === null) notes.push('First lap time saved for this track.');
      }
    }
    if (record) { bonus += 25; notes.push('New best lap! +25 coins'); }

    const collected = Math.max(0, Math.floor(r.coinsCollected));
    const s = this.data.stats;
    s.races++;
    if (r.mode === 'online') s.online++;

    // Day streak: one finished race a day keeps it going
    this.ensureDay();
    const now = this.clock();
    const today = dayKey(now);
    let streakBonus = 0;
    if (this.data.streak.last !== today) {
      this.data.streak = { last: today, count: this.data.streak.last === yesterdayKey(now) ? this.data.streak.count + 1 : 1 };
      if (this.data.streak.count >= 2) { streakBonus = 10 * Math.min(this.data.streak.count, 7); notes.push(`🔥 ${this.data.streak.count}-day streak: +${streakBonus} coins`); }
    }

    // Daily challenges
    const facts: RaceFacts = { mode: r.mode, place, racers: r.racers, coinsCollected: collected, laps: r.laps, track: r.track, record };
    const dailyDone: Reward['daily'] = [];
    let dailyCoins = 0;
    const dd = this.data.daily;
    dd.picks.forEach((id, i) => {
      if (dd.done[i]) return;
      const { def, track } = dailyDef(id);
      const add = track !== undefined ? (track === r.track ? 1 : 0) : def.gain(facts);
      dd.progress[i] = Math.min(def.target, dd.progress[i] + add);
      if (dd.progress[i] >= def.target) {
        dd.done[i] = true;
        const rw = TIER_REWARD[def.tier];
        xp += rw.xp; dailyCoins += rw.coins; s.dailyDone++;
        dailyDone.push({ text: def.text.replace('{track}', track !== undefined ? (this.trackNames[track] ?? `track ${track + 1}`) : ''), coins: rw.coins, xp: rw.xp });
      }
    });
    if (dd.done.every(Boolean) && !dd.bonus) {
      dd.bonus = true; xp += DAILY_BONUS.xp; dailyCoins += DAILY_BONUS.coins;
      dailyDone.push({ text: 'All three daily challenges done!', coins: DAILY_BONUS.coins, xp: DAILY_BONUS.xp });
    }

    this.data.xp += xp;
    this.data.coins += collected + bonus + streakBonus + dailyCoins;
    if (r.mode !== 'trial' && others > 0) { if (place === 1) s.wins++; if (place <= 3) s.podiums++; }
    s.coinsEarned += collected + bonus;
    if (r.mode === 'champ' && r.cupPlace === 1) s.cups++;

    const after = this.level;
    const unlocked: string[] = [];
    for (let l = before + 1; l <= after; l++) {
      KART_DESIGNS.forEach((d, i) => { if (!this.ownsKart(i) && d.level === l) unlocked.push(`${d.name} (kart, 🪙${d.cost})`); });
      FLAMES.forEach((f, i) => { if (!this.ownsFlame(i) && f.level === l) unlocked.push(`${f.name} (nitro flame, 🪙${f.cost})`); });
      PAINTS.forEach((p, i) => { if (!this.ownsPaint(i) && p.level === l) unlocked.push(`${p.name} (paint, 🪙${p.cost})`); });
    }
    const badges = this.checkBadges().map((b) => ({ icon: b.icon, name: b.name, coins: b.coins }));
    const badgeCoins = badges.reduce((a, b) => a + b.coins, 0);
    this.save();
    const extra = streakBonus + dailyCoins + badgeCoins;
    return {
      xp, coins: collected + bonus + extra, collected, bonus, levelBefore: before, levelAfter: after, record, unlocked, notes,
      daily: dailyDone, badges, streak: this.data.streak.count, streakBonus, extraCoins: extra,
    };
  }
}
