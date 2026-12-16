import { normalizeRoomCode, type ClientMsg, type ResultEntry, type RoomSnapshot, type ServerMsg, type SnapMsg, type StartInfo } from '@shared/protocol';

export type NetStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface NetHandlers {
  status?: (s: NetStatus) => void;
  snapshot?: (s: RoomSnapshot) => void;
  error?: (code: string, message: string, fatal: boolean) => void;
  start?: (info: StartInfo) => void;
  kicked?: () => void;
  snap?: (m: SnapMsg) => void;
  results?: (list: ResultEntry[]) => void;
  emote?: (pid: string, name: string, i: number) => void;
}

/** Where the room server is. See client/.env.example. */
export function serverBase(): string {
  const fromEnv = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const { protocol, hostname } = window.location;
  return `${protocol}//${hostname}:8787`;           // local testing: the server from `npm run dev` in /server
}

const unreachable = () =>
  `Cannot reach the game server (${serverBase()}). Is it running? Start it with "npm run dev" in the server folder.`;

export async function createRoom(): Promise<string> {
  let res: Response;
  try { res = await fetch(`${serverBase()}/api/rooms`, { method: 'POST' }); } catch { throw new Error(unreachable()); }
  const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
  if (!res.ok || !data.code) throw new Error(data.error ?? 'Could not create a room.');
  return data.code;
}

export interface RoomInfo { exists: boolean; players: number; max: number; status: string | null }

export async function roomInfo(code: string): Promise<RoomInfo> {
  let res: Response;
  try { res = await fetch(`${serverBase()}/api/rooms/${code}`); } catch { throw new Error(unreachable()); }
  return (await res.json()) as RoomInfo;
}

export async function pingServer(): Promise<boolean> {
  try { return (await fetch(`${serverBase()}/`)).ok; } catch { return false; }
}

/**
 * The connection to one room. It reconnects by itself when the network drops
 * (using a secret token saved in THIS browser tab, so the server knows it is still you).
 * It is kept per tab on purpose: two tabs can then be two different players (handy for testing).
 */
export class Net {
  status: NetStatus = 'idle';
  snapshot: RoomSnapshot | null = null;
  latency = 0;
  code = '';
  playerId = '';
  handlers: NetHandlers = {};

  private ws: WebSocket | null = null;
  private wantOpen = false;
  private retries = 0;
  private reconnectTimer = 0;
  private heartbeat = 0;
  private lastRx = 0;
  private offset = 0;           // server clock minus our clock (ms)
  private token = '';
  private name = 'Player';
  private kart = 0;

  /** The server's clock, so every player counts down to the same moment. */
  serverNow(): number { return Date.now() + this.offset; }

  get connected(): boolean { return this.status === 'connected'; }

  connect(code: string, name: string, kart: number): void {
    this.closeSocket();
    this.code = normalizeRoomCode(code) ?? code;
    this.name = name;
    this.kart = kart;
    this.snapshot = null;
    this.playerId = '';
    this.token = '';
    try {
      const saved = JSON.parse(sessionStorage.getItem(`ckb.room.${this.code}`) ?? 'null') as { playerId?: string; token?: string } | null;
      if (saved?.playerId && saved.token) { this.playerId = saved.playerId; this.token = saved.token; }
    } catch { /* ignore */ }
    this.wantOpen = true;
    this.retries = 0;
    this.setStatus('connecting');
    this.open();
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Leave on purpose (the server frees your place). */
  leave(): void {
    this.send({ t: 'leave' });
    this.forget();
    this.wantOpen = false;
    this.closeSocket();
    this.snapshot = null;
    this.playerId = '';
    this.token = '';
    this.setStatus('idle');
  }

  // ------------------------------------------------------------------ internals

  private setStatus(s: NetStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.handlers.status?.(s);
  }

  private forget(): void {
    try { sessionStorage.removeItem(`ckb.room.${this.code}`); } catch { /* ignore */ }
  }

  private open(): void {
    const url = serverBase().replace(/^http/, 'ws') + '/ws/' + this.code;
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch { this.afterDrop(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.lastRx = Date.now();
      this.send({ t: 'join', name: this.name, kart: this.kart, playerId: this.playerId || undefined, token: this.token || undefined });
      this.send({ t: 'ping', c: Date.now() });          // measure the delay right away
      window.clearInterval(this.heartbeat);
      this.heartbeat = window.setInterval(() => {
        if (Date.now() - this.lastRx > 25_000) { try { ws.close(); } catch { /* ignore */ } return; }
        this.send({ t: 'ping', c: Date.now() });
      }, 4000);
    };
    ws.onmessage = (ev) => {
      this.lastRx = Date.now();
      try { this.onMessage(JSON.parse(String(ev.data)) as ServerMsg); } catch { /* ignore broken messages */ }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      window.clearInterval(this.heartbeat);
      this.ws = null;
      if (ev.code === 4000) {          // another tab or device took over this player
        this.wantOpen = false;
        this.setStatus('closed');
        this.handlers.error?.('replaced', 'You joined from somewhere else, so this connection was closed.', true);
        return;
      }
      if (ev.code === 4003) return;    // removed by the host (handled by the 'kicked' message)
      this.afterDrop();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private afterDrop(): void {
    if (!this.wantOpen) { this.setStatus(this.status === 'idle' ? 'idle' : 'closed'); return; }
    this.retries++;
    if (this.retries > 10) {
      this.wantOpen = false;
      this.setStatus('closed');
      this.handlers.error?.('lost', 'Connection lost. Check your internet or whether the room still exists.', true);
      return;
    }
    this.setStatus('reconnecting');
    const delay = Math.min(8000, 500 * 2 ** (this.retries - 1));
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => { if (this.wantOpen) this.open(); }, delay);
  }

  private closeSocket(): void {
    window.clearInterval(this.heartbeat);
    window.clearTimeout(this.reconnectTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(); } catch { /* ignore */ } }
  }

  private syncClock(serverTime: number): void {
    this.offset = serverTime + this.latency / 2 - Date.now();
  }

  private onMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'welcome':
        this.playerId = msg.playerId;
        if (msg.token) this.token = msg.token;
        try { sessionStorage.setItem(`ckb.room.${this.code}`, JSON.stringify({ playerId: this.playerId, token: this.token })); } catch { /* ignore */ }
        this.snapshot = msg.snapshot;
        this.syncClock(msg.snapshot.serverTime);
        this.retries = 0;
        this.setStatus('connected');
        this.handlers.snapshot?.(msg.snapshot);
        break;
      case 'state':
        this.snapshot = msg.snapshot;
        this.handlers.snapshot?.(msg.snapshot);
        break;
      case 'start':
        {
          const { t: _t, ...info } = msg;
          this.send({ t: 'ping', c: Date.now() });        // fresh delay measurement just before the race
          this.handlers.start?.(info);
        }
        break;
      case 'snap':
        this.handlers.snap?.(msg);
        break;
      case 'results':
        this.handlers.results?.(msg.list);
        break;
      case 'pong':
        this.latency = Math.max(0, Date.now() - msg.c);
        this.syncClock(msg.serverTime);
        break;
      case 'emote':
        this.handlers.emote?.(msg.pid, msg.name, msg.i);
        break;
      case 'kicked':
        this.wantOpen = false;
        this.forget();
        this.closeSocket();
        this.snapshot = null;
        this.setStatus('closed');
        this.handlers.kicked?.();
        break;
      case 'error':
        this.handlers.error?.(msg.code, msg.message, !!msg.fatal);
        if (msg.fatal) {
          this.wantOpen = false;
          if (msg.code === 'auth' || msg.code === 'member') this.forget();
          this.closeSocket();
          this.setStatus('closed');
        }
        break;
    }
  }
}
