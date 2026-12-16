import {
  DEFAULT_SETTINGS, EMOTE_COOLDOWN_MS, MAX_RACERS, sanitizeName,
  type ClientMsg, type PlayerInfo, type RoomSettings, type RoomSnapshot, type RoomStatus, type ServerMsg,
} from '../../shared/protocol';

/**
 * The rules of a room. This file knows NOTHING about Cloudflare, so it can be tested on its own.
 * The Durable Object (room.ts) feeds it messages and sends out whatever it returns.
 * Every rule that matters (who is the host, who may start, how many racers) is decided HERE, on the server.
 */

export interface StoredPlayer {
  id: string;
  name: string;
  kart: number;
  tokenHash: string;
  ready: boolean;
  connected: boolean;
  joinedAt: number;
  lastSeen: number;
  disconnectedAt: number | null;
}

export interface RoomData {
  code: string;
  createdAt: number;
  hostId: string | null;
  status: RoomStatus;
  settings: RoomSettings;
  players: StoredPlayer[];
  raceStartedAt: number;
  emptySince: number | null;
  seed: number;
}

export type Outgoing = { to: string; msg: ServerMsg };   // to = player id, or '*' for everybody

export interface Result {
  outs: Outgoing[];
  changed: boolean;
  playerId?: string;
  kicked?: string[];        // sockets of these players must be closed
  removed?: string[];       // players removed from the room
  expired?: boolean;        // the room is over and its data should be erased
  error?: { code: string; message: string; fatal?: boolean };
}

export interface JoinAuth {
  newId: string;
  newToken: string;
  newTokenHash: string;
  givenTokenHash: string | null;
}

// Timings (milliseconds)
export const HOST_GRACE = 20_000;        // host offline this long -> someone else becomes host
export const LOBBY_GRACE = 60_000;       // offline this long in the lobby -> removed
export const RACE_GRACE = 180_000;       // offline this long during a race -> removed
export const EMPTY_TTL = 10 * 60_000;    // nobody connected this long -> room is deleted
export const UNUSED_TTL = 5 * 60_000;    // created but nobody ever joined -> deleted
export const MAX_AGE = 6 * 3_600_000;    // no room lives longer than this
export const MAX_RACE = 15 * 60_000;     // a race older than this goes back to the lobby
export const START_DELAY = 5_000;        // countdown shown after the host presses Start

const nothing = (): Result => ({ outs: [], changed: false });
const err = (code: string, message: string, fatal = false): Result => ({ outs: [], changed: false, error: { code, message, fatal } });

export class RoomLogic {
  constructor(public data: RoomData, private rand: () => number = Math.random) {}

  static create(code: string, now: number, rand: () => number = Math.random): RoomLogic {
    return new RoomLogic({
      code, createdAt: now, hostId: null, status: 'lobby',
      settings: { ...DEFAULT_SETTINGS }, players: [], raceStartedAt: 0, emptySince: null, seed: 0,
    }, rand);
  }

  // ------------------------------------------------------------------ views

  player(id: string | null | undefined): StoredPlayer | undefined {
    return id ? this.data.players.find((p) => p.id === id) : undefined;
  }

  /** CPU racers that will really race: never more than the free slots. */
  cpuCount(): number {
    const free = Math.max(0, MAX_RACERS - this.data.players.length);
    return this.data.settings.fill ? free : Math.min(this.data.settings.cpu, free);
  }

  snapshot(now: number): RoomSnapshot {
    const d = this.data;
    const players: PlayerInfo[] = d.players.map((p) => ({
      id: p.id, name: p.name, kart: p.kart, ready: p.ready, connected: p.connected, isHost: p.id === d.hostId,
    }));
    return {
      code: d.code, status: d.status, hostId: d.hostId, settings: { ...d.settings },
      cpuCount: this.cpuCount(), players, max: MAX_RACERS, serverTime: now,
    };
  }

  private state(now: number): Outgoing { return { to: '*', msg: { t: 'state', snapshot: this.snapshot(now) } }; }

  private connectedCount(): number { return this.data.players.filter((p) => p.connected).length; }

  private pickHost(): string | null {
    const sorted = [...this.data.players].sort((a, b) => a.joinedAt - b.joinedAt);
    return (sorted.find((p) => p.connected) ?? sorted[0])?.id ?? null;
  }

  private removePlayer(id: string): void {
    this.data.players = this.data.players.filter((p) => p.id !== id);
    if (this.data.hostId === id) this.data.hostId = this.pickHost();
  }

  // ------------------------------------------------------------------ actions

  join(m: Extract<ClientMsg, { t: 'join' }>, auth: JoinAuth, now: number): Result {
    const d = this.data;
    const existing = this.player(m.playerId);
    if (existing) {
      // Coming back after a lost connection: the secret token proves who you are.
      if (!auth.givenTokenHash || auth.givenTokenHash !== existing.tokenHash) {
        return err('auth', 'Could not rejoin this room (identity check failed).', true);
      }
      existing.connected = true;
      existing.disconnectedAt = null;
      existing.lastSeen = now;
      d.emptySince = null;
      return {
        outs: [
          { to: existing.id, msg: { t: 'welcome', playerId: existing.id, snapshot: this.snapshot(now) } },
          this.state(now),
        ],
        changed: true, playerId: existing.id,
      };
    }
    if (d.status === 'racing') return err('racing', 'A race is in progress. Try again when it ends.', true);
    if (d.players.length >= MAX_RACERS) return err('full', 'This room is full (12 racers).', true);

    // Names must be unique inside a room
    let name = sanitizeName(m.name) ?? 'Player';
    const taken = (n: string) => d.players.some((p) => p.name.toLowerCase() === n.toLowerCase());
    if (taken(name)) {
      let k = 2;
      while (taken(`${name.slice(0, 13)} ${k}`)) k++;
      name = `${name.slice(0, 13)} ${k}`;
    }
    d.players.push({
      id: auth.newId, name, kart: m.kart, tokenHash: auth.newTokenHash, ready: false,
      connected: true, joinedAt: now, lastSeen: now, disconnectedAt: null,
    });
    if (!d.hostId) d.hostId = auth.newId;
    d.emptySince = null;
    return {
      outs: [
        { to: auth.newId, msg: { t: 'welcome', playerId: auth.newId, token: auth.newToken, snapshot: this.snapshot(now) } },
        this.state(now),
      ],
      changed: true, playerId: auth.newId,
    };
  }

  disconnect(id: string, now: number): Result {
    const p = this.player(id);
    if (!p || !p.connected) return nothing();
    p.connected = false;
    p.disconnectedAt = now;
    p.lastSeen = now;
    if (this.connectedCount() === 0) this.data.emptySince = now;
    return { outs: [this.state(now)], changed: true };
  }

  private readonly lastEmote = new Map<string, number>();

  /** A preset quick-chat message. Only room members can send one, at most one every EMOTE_COOLDOWN_MS. */
  emote(id: string, i: number, now: number): Result {
    const p = this.player(id);
    if (!p) return err('member', 'You are not in this room.', true);
    if (now - (this.lastEmote.get(id) ?? -Infinity) < EMOTE_COOLDOWN_MS) return err('rate', 'Slow down a little.');
    this.lastEmote.set(id, now);
    return { outs: [{ to: '*', msg: { t: 'emote', pid: id, name: p.name, i } }], changed: false };
  }

  setReady(id: string, ready: boolean, now: number): Result {
    const p = this.player(id);
    if (!p) return err('member', 'You are not in this room.', true);
    if (this.data.status !== 'lobby') return err('state', 'You can only change ready in the lobby.');
    if (p.ready === ready) return nothing();
    p.ready = ready;
    return { outs: [this.state(now)], changed: true };
  }

  profile(id: string, m: Extract<ClientMsg, { t: 'profile' }>, now: number): Result {
    const p = this.player(id);
    if (!p) return err('member', 'You are not in this room.', true);
    if (this.data.status !== 'lobby') return err('state', 'You can only change your profile in the lobby.');
    if (m.name !== undefined) p.name = m.name;
    if (m.kart !== undefined) p.kart = m.kart;
    return { outs: [this.state(now)], changed: true };
  }

  settings(id: string, m: Extract<ClientMsg, { t: 'settings' }>, now: number): Result {
    if (!this.player(id)) return err('member', 'You are not in this room.', true);
    if (this.data.hostId !== id) return err('host', 'Only the host can change the settings.');
    if (this.data.status !== 'lobby') return err('state', 'Settings can only change in the lobby.');
    const s = this.data.settings;
    if (m.track !== undefined) s.track = m.track;
    if (m.cpu !== undefined) s.cpu = m.cpu;
    if (m.fill !== undefined) s.fill = m.fill;
    if (m.difficulty !== undefined) s.difficulty = m.difficulty;
    if (m.laps !== undefined) s.laps = m.laps;
    return { outs: [this.state(now)], changed: true };
  }

  start(id: string, now: number): Result {
    const d = this.data;
    if (!this.player(id)) return err('member', 'You are not in this room.', true);
    if (d.hostId !== id) return err('host', 'Only the host can start the race.');
    if (d.status !== 'lobby') return err('state', 'A race is already running.');
    const waiting = d.players.filter((p) => p.connected && p.id !== d.hostId && !p.ready);
    if (waiting.length > 0) return err('notready', `Waiting for ${waiting.length} player${waiting.length > 1 ? 's' : ''} to get ready.`);
    d.status = 'racing';
    d.raceStartedAt = now;
    d.seed = Math.floor(this.rand() * 2_000_000_000);
    return {
      outs: [
        { to: '*', msg: { t: 'start', startAt: now + START_DELAY, settings: { ...d.settings }, cpuCount: this.cpuCount(), seed: d.seed } },
        this.state(now),
      ],
      changed: true,
    };
  }

  toLobby(id: string, now: number): Result {
    const d = this.data;
    if (!this.player(id)) return err('member', 'You are not in this room.', true);
    if (d.hostId !== id) return err('host', 'Only the host can go back to the lobby.');
    if (d.status !== 'racing') return nothing();
    this.resetToLobby();
    return { outs: [this.state(now)], changed: true };
  }

  private resetToLobby(): void {
    this.data.status = 'lobby';
    this.data.players.forEach((p) => { p.ready = false; });
  }

  /** The race is over (called by the server itself): back to the lobby. */
  endRace(now: number): Result {
    if (this.data.status !== 'racing') return nothing();
    this.resetToLobby();
    return { outs: [this.state(now)], changed: true };
  }

  kick(id: string, target: string, now: number): Result {
    const d = this.data;
    if (!this.player(id)) return err('member', 'You are not in this room.', true);
    if (d.hostId !== id) return err('host', 'Only the host can remove players.');
    if (target === id || !this.player(target)) return err('target', 'That player is not in the room.');
    this.removePlayer(target);
    return {
      outs: [{ to: target, msg: { t: 'kicked' } }, this.state(now)],
      changed: true, kicked: [target], removed: [target],
    };
  }

  leave(id: string, now: number): Result {
    if (!this.player(id)) return nothing();
    this.removePlayer(id);
    const res: Result = { outs: [this.state(now)], changed: true, removed: [id] };
    if (this.data.players.length === 0) res.expired = true;
    return res;
  }

  // ------------------------------------------------------------------ time

  /** Handles timeouts. Called from the Durable Object's alarm. */
  tick(now: number): Result {
    const d = this.data;
    const removed: string[] = [];
    let changed = false;

    if (now - d.createdAt > MAX_AGE) return { outs: [], changed: true, expired: true };
    if (d.players.length === 0 && now - d.createdAt > UNUSED_TTL) return { outs: [], changed: true, expired: true };
    if (d.emptySince !== null && now - d.emptySince > EMPTY_TTL) return { outs: [], changed: true, expired: true };

    if (d.status === 'racing' && now - d.raceStartedAt > MAX_RACE) {
      this.resetToLobby();
      changed = true;
    }

    // Host has been offline for a while: hand the room to someone who is here
    const host = this.player(d.hostId);
    if (host && !host.connected && host.disconnectedAt !== null && now - host.disconnectedAt >= HOST_GRACE) {
      const next = this.pickHost();
      if (next && next !== d.hostId && this.player(next)?.connected) { d.hostId = next; changed = true; }
    }

    // Players who stayed away too long are removed
    for (const p of [...d.players]) {
      const grace = d.status === 'racing' ? RACE_GRACE : LOBBY_GRACE;
      if (!p.connected && p.disconnectedAt !== null && now - p.disconnectedAt >= grace) {
        this.removePlayer(p.id);
        removed.push(p.id);
        changed = true;
      }
    }
    if (d.players.length === 0 && removed.length > 0) return { outs: [], changed: true, removed, expired: true };

    return { outs: changed ? [this.state(now)] : [], changed, removed };
  }

  /** When should the next timeout check run? (milliseconds since 1970) */
  nextAlarm(now: number): number {
    const d = this.data;
    const times: number[] = [d.createdAt + MAX_AGE];
    if (d.players.length === 0) times.push(d.createdAt + UNUSED_TTL);
    if (d.emptySince !== null) times.push(d.emptySince + EMPTY_TTL);
    if (d.status === 'racing') times.push(d.raceStartedAt + MAX_RACE);
    for (const p of d.players) {
      if (!p.connected && p.disconnectedAt !== null) {
        times.push(p.disconnectedAt + (d.status === 'racing' ? RACE_GRACE : LOBBY_GRACE));
        if (p.id === d.hostId) times.push(p.disconnectedAt + HOST_GRACE);
      }
    }
    return Math.max(now + 1000, Math.min(...times));
  }
}
