/**
 * The messages between the game (browser) and the room server.
 * This file is used by BOTH sides, so they always agree. Nothing here is secret.
 * The server never trusts the browser: every message is checked by parseClientMessage().
 */

export const MAX_RACERS = 12;          // humans + CPU racers together
export const KART_COUNT = 14;         // kart designs (see client KART_DESIGNS)
export const PAINT_COUNT = 8;         // paint jobs (see client PAINTS)
export const FLAME_COUNT = 8;         // nitro flame styles (see client FLAMES)
/** A kart's look travels as ONE number: kart + paint * KART_COUNT + flame * KART_COUNT * PAINT_COUNT. */
export const LOOK_COUNT = KART_COUNT * PAINT_COUNT * FLAME_COUNT;
export const lookKart = (look: number): number => ((look % KART_COUNT) + KART_COUNT) % KART_COUNT;
export const lookPaint = (look: number): number => Math.floor(look / KART_COUNT) % PAINT_COUNT;
export const lookFlame = (look: number): number => Math.floor(look / (KART_COUNT * PAINT_COUNT)) % FLAME_COUNT;
export const makeLook = (kart: number, paint: number, flame = 0): number => kart + paint * KART_COUNT + flame * KART_COUNT * PAINT_COUNT;
export const EMOTE_COUNT = 12;        // preset quick-chat messages (see client EMOTES). No free text, so nothing rude can be sent.
export const EMOTE_COOLDOWN_MS = 1500; // one emote per player per 1.5 seconds
export const TRACK_COUNT = 5;
export const MIN_LAPS = 1;
export const MAX_LAPS = 5;
export const MAX_NAME_LENGTH = 16;
export const ROOM_CODE_LENGTH = 5;
/** No I, O, 0 or 1, so codes are easy to read out loud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_MESSAGE_BYTES = 2048;

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTY_LIST: Difficulty[] = ['easy', 'normal', 'hard'];
export type RoomStatus = 'lobby' | 'racing';

export interface RoomSettings {
  track: number;            // 0..TRACK_COUNT-1
  cpu: number;              // CPU racers wanted (0..11)
  fill: boolean;            // true = CPU racers fill every empty slot
  difficulty: Difficulty;
  laps: number;
}

export const DEFAULT_SETTINGS: RoomSettings = { track: 0, cpu: 0, fill: false, difficulty: 'normal', laps: 3 };

export interface PlayerInfo {
  id: string;
  name: string;
  kart: number;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

/** What every player sees about the room. */
export interface RoomSnapshot {
  code: string;
  status: RoomStatus;
  hostId: string | null;
  settings: RoomSettings;
  cpuCount: number;         // CPU racers that will really race (after the 12-racer limit)
  players: PlayerInfo[];
  max: number;
  serverTime: number;
}

// ---------------------------------------------------------------- browser -> server

export type ClientMsg =
  | { t: 'join'; name: string; kart: number; playerId?: string; token?: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'profile'; name?: string; kart?: number }
  | { t: 'settings'; track?: number; cpu?: number; fill?: boolean; difficulty?: Difficulty; laps?: number }
  | { t: 'start' }
  | { t: 'toLobby' }
  | { t: 'kick'; playerId: string }
  | { t: 'leave' }
  | { t: 'emote'; i: number }                           // a preset quick-chat message
  | { t: 'input'; k: number; s: number; f: number }   // buttons for simulation step k: steer -100..100, f = button bits
  | { t: 'ping'; c: number };

// ---------------------------------------------------------------- server -> browser

/** One racer in a live race. `i` is the racer number used in every snapshot. */
export interface RosterEntry {
  i: number;
  name: string;
  kart: number;             // kart style
  cpu: number;              // CPU number (0, 1, 2 ...) or -1 for a human
}

export interface StartInfo {
  startAt: number;          // server clock (ms) when step 0 (and the countdown) begins
  settings: RoomSettings;
  cpuCount: number;
  seed: number;
  racers?: RosterEntry[];   // who is racing
  you?: number;             // your own racer number
  resume?: boolean;         // true when you are rejoining a race that is already running
}

export interface SnapMsg {
  t: 'snap';
  k: number;                // simulation step this snapshot is from
  r: number[][];            // one array per racer, see RaceSim.snapshotBase()
  pl: number[];             // racer numbers in race order (1st first), decided by the server
  bm: number;               // item boxes available (bits)
  cm: number[];             // coins available (bits)
  bn: number[][];           // banana peels [x, z, owner]
  ev: number[][];           // events [kind, racer, item]
  me?: number[];            // YOUR kart's full state (to check your prediction)
  lt?: number[];            // YOUR lap times
  lg?: number;              // how many of YOUR button presses arrived too late since the last snapshot
}

export interface ResultEntry { racer: number; place: number; finished: boolean; time: number }

export type ServerMsg =
  | { t: 'welcome'; playerId: string; token?: string; snapshot: RoomSnapshot }
  | { t: 'state'; snapshot: RoomSnapshot }
  | ({ t: 'start' } & StartInfo)
  | SnapMsg
  | { t: 'results'; list: ResultEntry[] }
  | { t: 'error'; code: string; message: string; fatal?: boolean }
  | { t: 'emote'; pid: string; name: string; i: number }
  | { t: 'pong'; c: number; serverTime: number }
  | { t: 'kicked' };

// ---------------------------------------------------------------- checking

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Cleans a player name. Returns null if nothing usable is left. */
export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^\p{L}\p{N} _.\-!]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/** Makes a typed room code tidy (upper case, only allowed letters). Returns null if it is not valid. */
export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/**
 * Turns text from the network into a checked message. Anything unexpected returns null.
 * The server calls this for EVERY message, so a hacked browser cannot send nonsense through.
 */
export function parseClientMessage(raw: string): ClientMsg | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return null; }
  if (typeof m !== 'object' || m === null) return null;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case 'join': {
      const name = sanitizeName(o.name);
      if (!name || !isInt(o.kart, 0, LOOK_COUNT - 1)) return null;
      const out: ClientMsg = { t: 'join', name, kart: o.kart };
      if (o.playerId !== undefined) {
        if (typeof o.playerId !== 'string' || !/^[a-f0-9]{16,32}$/.test(o.playerId)) return null;
        out.playerId = o.playerId;
      }
      if (o.token !== undefined) {
        if (typeof o.token !== 'string' || !/^[a-f0-9]{32,64}$/.test(o.token)) return null;
        out.token = o.token;
      }
      return out;
    }
    case 'ready':
      return typeof o.ready === 'boolean' ? { t: 'ready', ready: o.ready } : null;
    case 'profile': {
      const out: ClientMsg = { t: 'profile' };
      if (o.name !== undefined) { const n = sanitizeName(o.name); if (!n) return null; out.name = n; }
      if (o.kart !== undefined) { if (!isInt(o.kart, 0, LOOK_COUNT - 1)) return null; out.kart = o.kart; }
      return out;
    }
    case 'settings': {
      const out: ClientMsg = { t: 'settings' };
      if (o.track !== undefined) { if (!isInt(o.track, 0, TRACK_COUNT - 1)) return null; out.track = o.track; }
      if (o.cpu !== undefined) { if (!isInt(o.cpu, 0, MAX_RACERS - 1)) return null; out.cpu = o.cpu; }
      if (o.fill !== undefined) { if (typeof o.fill !== 'boolean') return null; out.fill = o.fill; }
      if (o.difficulty !== undefined) {
        if (typeof o.difficulty !== 'string' || !(DIFFICULTY_LIST as string[]).includes(o.difficulty)) return null;
        out.difficulty = o.difficulty as Difficulty;
      }
      if (o.laps !== undefined) { if (!isInt(o.laps, MIN_LAPS, MAX_LAPS)) return null; out.laps = o.laps; }
      return out;
    }
    case 'start': return { t: 'start' };
    case 'toLobby': return { t: 'toLobby' };
    case 'leave': return { t: 'leave' };
    case 'emote': return isInt(o.i, 0, EMOTE_COUNT - 1) ? { t: 'emote', i: o.i } : null;
    case 'kick':
      return typeof o.playerId === 'string' && /^[a-f0-9]{16,32}$/.test(o.playerId) ? { t: 'kick', playerId: o.playerId } : null;
    case 'input':
      return isInt(o.k, 0, 100_000_000) && isInt(o.s, -100, 100) && isInt(o.f, 0, 63)
        ? { t: 'input', k: o.k, s: o.s, f: o.f } : null;
    case 'ping':
      return typeof o.c === 'number' && Number.isFinite(o.c) ? { t: 'ping', c: o.c } : null;
    default:
      return null;
  }
}
