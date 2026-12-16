import {
  DIFFICULTY_LIST, MAX_LAPS, MAX_RACERS, MIN_LAPS, normalizeRoomCode, sanitizeName,
  type ResultEntry, type RoomSnapshot, type SnapMsg, type StartInfo,
} from '@shared/protocol';
import { Net, createRoom, pingServer, roomInfo, serverBase, type NetStatus } from '../net/Net';

export interface LobbyHost {
  trackNames: { icon: string; name: string }[];
  kartNames: string[];
  currentKart(): number;                 // the kart you have equipped in the garage
  ownsKart(i: number): boolean;
  lookOf(kart: number): number;          // kart + your paint, as the single number the server stores
  isRacingOnline(): boolean;
  onStartRace(info: StartInfo): void;
  onSnapshot(s: RoomSnapshot): void;
  onKartChosen(i: number): void;
  onEmote(pid: string, name: string, i: number, mine: boolean): void;
  onSnap(m: SnapMsg): void;
  onResults(list: ResultEntry[]): void;
  onStatus(s: NetStatus): void;
  onLeft(): void;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** The online screens: create / join a room, then the lobby with players, settings and Start. */
export class Lobby {
  private readonly root = document.getElementById('lobby')!;
  private open_ = false;
  private view: 'home' | 'room' = 'home';
  private name: string;
  private kart = 0;
  private busy = false;
  private message = '';

  constructor(private readonly net: Net, private readonly host: LobbyHost) {
    let name = '';
    try {
      name = localStorage.getItem('ckb.name') ?? '';
    } catch { /* ignore */ }
    this.kart = this.host.currentKart();
    this.name = sanitizeName(name) ?? `Player${100 + Math.floor(Math.random() * 900)}`;

    net.handlers = {
      status: (st) => { this.onStatus(); this.host.onStatus(st); },
      snap: (m) => this.host.onSnap(m),
      results: (list) => this.host.onResults(list),
      snapshot: (s) => this.onSnapshot(s),
      error: (_c, m, fatal) => this.onError(m, fatal),
      start: (info) => { this.close(); this.host.onStartRace(info); },
      emote: (pid, name, i) => this.host.onEmote(pid, name, i, pid === this.net.playerId),
      kicked: () => { this.view = 'home'; this.message = 'You were removed from the room by the host.'; this.host.onLeft(); this.render(); },
    };
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('input', (e) => this.onInput(e));

    // Invite links look like  https://your-game/?room=ABCDE
    const wanted = normalizeRoomCode(new URLSearchParams(window.location.search).get('room'));
    this.render();
    if (wanted) {
      this.open();
      const input = document.getElementById('l-code') as HTMLInputElement | null;
      if (input) input.value = wanted;
    }
  }

  get isOpen(): boolean { return this.open_; }

  open(focus: 'any' | 'create' | 'join' = 'any'): void {
    this.open_ = true;
    this.root.classList.remove('hidden');
    if (this.view === 'home') {
      this.render();                     // pick up the current kart and name
      void this.checkServer();
      const target = focus === 'join' ? document.getElementById('l-code') : focus === 'create' ? this.root.querySelector<HTMLElement>('[data-act="create"]') : null;
      target?.focus();
    }
  }

  /** True while you are in an online room (lobby or race). */
  get inRoom(): boolean { return this.view === 'room' && this.net.connected; }

  /** Sends a quick-chat message. The server checks it and passes it to everyone in the room. */
  sendEmote(i: number): void {
    if (this.net.connected) this.net.send({ t: 'emote', i });
  }

  /** Leaves the room (used when you quit to the main menu). */
  leaveRoom(): void {
    this.net.leave();
    this.view = 'home';
    this.message = '';
    this.render();
  }

  /** The name was changed in the profile screen. */
  setName(name: string): void {
    this.name = sanitizeName(name) ?? this.name;
    if (this.view === 'home') this.render();
    if (this.net.connected) this.net.send({ t: 'profile', name: this.name });
  }

  close(): void {
    this.open_ = false;
    this.root.classList.add('hidden');
  }

  /** Call after the garage selection changed. */
  setKart(i: number): void {
    this.kart = i;
    if (this.net.connected) this.net.send({ t: 'profile', kart: this.host.lookOf(i) });
  }

  /** Kart buttons; karts you have not unlocked are greyed out. */
  private kartChips(): string {
    return this.host.kartNames.map((k, i) => {
      const owned = this.host.ownsKart(i);
      return `<button class="chip${i === this.kart ? ' on' : ''}${owned ? '' : ' locked'}" data-i="${i}" ${owned ? '' : 'disabled'}>${owned ? '' : '🔒 '}${esc(k)}</button>`;
    }).join('');
  }

  // ------------------------------------------------------------------ events

  private onStatus(): void {
    if (this.view === 'room') this.renderRoom();
  }

  private onSnapshot(s: RoomSnapshot): void {
    if (this.view === 'home') { this.view = 'room'; this.message = ''; this.render(); } else this.renderRoom();
    this.host.onSnapshot(s);
  }

  private onError(message: string, fatal: boolean): void {
    this.message = message;
    if (fatal && !this.net.snapshot) { this.view = 'home'; this.render(); this.host.onLeft(); return; }
    if (fatal) { this.view = 'home'; this.render(); this.host.onLeft(); return; }
    this.showMessage();
  }

  private onInput(e: Event): void {
    const t = e.target as HTMLInputElement;
    if (t.id === 'l-name') {
      this.name = sanitizeName(t.value) ?? this.name;
      try { localStorage.setItem('ckb.name', this.name); } catch { /* ignore */ }
    } else if (t.id === 'l-code') {
      t.value = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
  }

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    if (t === this.root) { this.close(); return; }
    const act = t.closest<HTMLElement>('[data-act]');
    const chip = t.closest<HTMLElement>('.chip[data-i]');
    const snap = this.net.snapshot;
    const send = this.net.send.bind(this.net);

    if (act) {
      switch (act.dataset.act) {
        case 'close': this.close(); break;
        case 'create': void this.create(); break;
        case 'join': void this.join(); break;
        case 'ready': {
          const me = snap?.players.find((p) => p.id === this.net.playerId);
          send({ t: 'ready', ready: !me?.ready });
          break;
        }
        case 'start': send({ t: 'start' }); break;
        case 'toLobby': send({ t: 'toLobby' }); break;
        case 'leave':
          this.net.leave();
          this.view = 'home'; this.message = '';
          this.host.onLeft();
          this.render();
          break;
        case 'copy': void this.copyLink(); break;
        case 'kick': send({ t: 'kick', playerId: act.dataset.id ?? '' }); break;
        case 'cpu-': if (snap) send({ t: 'settings', cpu: Math.max(0, snap.settings.cpu - 1) }); break;
        case 'cpu+': if (snap) send({ t: 'settings', cpu: Math.min(MAX_RACERS - 1, snap.settings.cpu + 1) }); break;
        case 'laps-': if (snap) send({ t: 'settings', laps: Math.max(MIN_LAPS, snap.settings.laps - 1) }); break;
        case 'laps+': if (snap) send({ t: 'settings', laps: Math.min(MAX_LAPS, snap.settings.laps + 1) }); break;
        case 'fill': if (snap) send({ t: 'settings', fill: !snap.settings.fill }); break;
      }
      return;
    }
    if (chip) {
      const group = chip.parentElement?.dataset.group;
      const i = Number(chip.dataset.i);
      if (group === 'kart') {
        if (!this.host.ownsKart(i)) return;                 // locked karts cannot be picked here: buy them in the garage
        this.kart = i;
        this.host.onKartChosen(i);
        if (this.net.connected) send({ t: 'profile', kart: this.host.lookOf(i) });
        chip.parentElement?.querySelectorAll('.chip').forEach((c, k) => c.classList.toggle('on', k === i));
      } else if (group === 'stTrack') send({ t: 'settings', track: i });
      else if (group === 'stDiff') send({ t: 'settings', difficulty: DIFFICULTY_LIST[i] });
    }
  }

  // ------------------------------------------------------------------ actions

  private async checkServer(): Promise<void> {
    const el = document.getElementById('l-server');
    if (!el) return;
    el.textContent = `Server: ${serverBase()} … checking`;
    const ok = await pingServer();
    const again = document.getElementById('l-server');
    if (again) again.textContent = ok ? `Server: ${serverBase()} ✔ reachable` : `Server: ${serverBase()} ✖ not reachable. Start it with "npm run dev" in the server folder.`;
  }

  private setBusy(on: boolean): void {
    this.busy = on;
    this.root.querySelectorAll<HTMLButtonElement>('[data-act="create"],[data-act="join"]').forEach((b) => { b.disabled = on; });
  }

  private async create(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    this.message = 'Creating room…';
    this.showMessage();
    try {
      const code = await createRoom();
      this.net.connect(code, this.name, this.host.lookOf(this.kart));
      this.message = 'Joining…';
    } catch (e) {
      this.message = e instanceof Error ? e.message : 'Could not create a room.';
    }
    this.showMessage();
    this.setBusy(false);
  }

  private async join(): Promise<void> {
    if (this.busy) return;
    const input = document.getElementById('l-code') as HTMLInputElement | null;
    const code = normalizeRoomCode(input?.value);
    if (!code) { this.message = 'Type the 5-letter room code.'; this.showMessage(); return; }
    this.setBusy(true);
    this.message = 'Looking for the room…';
    this.showMessage();
    try {
      const info = await roomInfo(code);
      if (!info.exists) this.message = 'No room with that code. Check the letters.';
      else if (info.players >= info.max) this.message = 'That room is full.';
      else if (info.status === 'racing') this.message = 'A race is running in that room. Try again in a few minutes.';
      else { this.net.connect(code, this.name, this.host.lookOf(this.kart)); this.message = 'Joining…'; }
    } catch (e) {
      this.message = e instanceof Error ? e.message : 'Could not join.';
    }
    this.showMessage();
    this.setBusy(false);
  }

  private async copyLink(): Promise<void> {
    const link = `${window.location.origin}${window.location.pathname}?room=${this.net.code}`;
    try { await navigator.clipboard.writeText(link); this.message = 'Invite link copied!'; } catch { this.message = link; }
    this.showMessage();
  }

  // ------------------------------------------------------------------ drawing

  private showMessage(): void {
    const el = document.getElementById('l-msg');
    if (el) el.textContent = this.message;
  }

  private render(): void {
    if (this.view === 'home') {
      this.root.innerHTML = `
        <div class="menu-card lobby-card">
          <div class="menu-head"><h2>🌐 Online</h2><button class="chip" data-act="close">✕ Close</button></div>
          <div class="menu-grid">
            <section>
              <h4>Your name</h4>
              <input id="l-name" class="text-in" maxlength="16" autocomplete="off" value="${esc(this.name)}">
              <h4>Your kart</h4>
              <div class="chips" data-group="kart">${this.kartChips()}</div>
              <p class="note" id="l-server"></p>
            </section>
            <section>
              <h4>Make a private room</h4>
              <button class="chip on" data-act="create">➕ Create room</button>
              <h4>Join a friend's room</h4>
              <div class="row"><input id="l-code" class="text-in code-in" maxlength="5" placeholder="ABCDE" autocomplete="off" autocapitalize="characters"><button class="chip on" data-act="join">Join</button></div>
              <p class="note err" id="l-msg">${esc(this.message)}</p>
            </section>
          </div>
        </div>`;
      if (this.open_) void this.checkServer();
    } else {
      this.root.innerHTML = '<div class="menu-card lobby-card" id="l-room"></div>';
      this.renderRoom();
    }
  }

  private statusPill(s: NetStatus): string {
    switch (s) {
      case 'connected': return `<span class="pill ok">🟢 Connected · ${Math.round(this.net.latency)} ms</span>`;
      case 'connecting': return '<span class="pill wait">🟡 Connecting…</span>';
      case 'reconnecting': return '<span class="pill wait">🟡 Reconnecting…</span>';
      default: return '<span class="pill bad">🔴 Disconnected</span>';
    }
  }

  private renderRoom(): void {
    const el = document.getElementById('l-room');
    const s = this.net.snapshot;
    if (!el || !s) return;
    const me = s.players.find((p) => p.id === this.net.playerId);
    const isHost = !!me?.isHost;
    const racing = s.status === 'racing';
    const t = s.settings;
    const humans = s.players.length;

    const rows = s.players.map((p) => `
      <li class="${p.id === this.net.playerId ? 'me' : ''}">
        <span class="cdot ${p.connected ? 'on' : 'off'}" title="${p.connected ? 'connected' : 'offline'}"></span>
        <span class="pname">${p.isHost ? '👑 ' : ''}${esc(p.name)}${p.id === this.net.playerId ? ' (you)' : ''}</span>
        <span class="pkart">${esc(this.host.kartNames[p.kart % this.host.kartNames.length] ?? '')}</span>
        <span class="pready">${p.isHost ? '—' : p.ready ? '✅ ready' : '⏳'}</span>
        ${isHost && !p.isHost ? `<button class="chip kick" data-act="kick" data-id="${p.id}" title="Remove">✕</button>` : ''}
      </li>`).join('');

    const chips = (group: string, items: string[], on: number) =>
      `<div class="chips" data-group="${group}">${items.map((x, i) => `<button class="chip${i === on ? ' on' : ''}" data-i="${i}">${x}</button>`).join('')}</div>`;
    const stepper = (label: string, value: number, dec: string, inc: string) =>
      `<div class="row"><span class="lbl">${label}: <b>${value}</b></span><button class="chip" data-act="${dec}">−</button><button class="chip" data-act="${inc}">+</button></div>`;

    const settings = isHost && !racing ? `
        <h4>Track</h4>${chips('stTrack', this.host.trackNames.map((x) => `${x.icon} ${esc(x.name)}`), t.track)}
        ${stepper('CPU racers', t.cpu, 'cpu-', 'cpu+')}
        <div class="row"><button class="chip${t.fill ? ' on' : ''}" data-act="fill">${t.fill ? '✔' : '✖'} CPU fill empty slots</button></div>
        <h4>CPU difficulty</h4>${chips('stDiff', DIFFICULTY_LIST.map((d) => d[0].toUpperCase() + d.slice(1)), DIFFICULTY_LIST.indexOf(t.difficulty))}
        ${stepper('Laps', t.laps, 'laps-', 'laps+')}`
      : `<h4>Race settings ${isHost ? '' : '(host chooses)'}</h4>
        <p class="note">${this.host.trackNames[t.track]?.icon ?? ''} ${esc(this.host.trackNames[t.track]?.name ?? '')}<br>
        ${s.cpuCount} CPU racers${t.fill ? ' (fills empty slots)' : ''} · ${t.difficulty} · ${t.laps} laps</p>`;

    const waiting = s.players.filter((p) => p.connected && !p.isHost && !p.ready).length;
    let actions = '';
    if (racing) {
      actions = this.host.isRacingOnline()
        ? `<span class="note">Race in progress…</span>`
        : `<span class="note">A race is in progress. You can join the next one.</span>`;
      if (isHost) actions += '<button class="chip on" data-act="toLobby">↩ Back to lobby</button>';
    } else if (isHost) {
      actions = `<button class="chip on big" data-act="start"${waiting > 0 ? ' disabled' : ''}>🏁 Start race</button>` +
        (waiting > 0 ? `<span class="note">Waiting for ${waiting} player${waiting > 1 ? 's' : ''} to get ready…</span>` : '');
    } else {
      actions = `<button class="chip on big" data-act="ready">${me?.ready ? '⏳ Not ready' : '✅ I\'m ready'}</button><span class="note">Waiting for the host to start…</span>`;
    }

    el.innerHTML = `
      <div class="menu-head">
        <h2>Room <span class="code-big">${esc(s.code)}</span></h2>
        <div class="chips"><button class="chip" data-act="copy">📋 Invite link</button><button class="chip" data-act="close">✕ Hide</button></div>
      </div>
      <div>${this.statusPill(this.net.status)}</div>
      <div class="menu-grid">
        <section>
          <h4>Players ${humans}/${MAX_RACERS}</h4>
          <ul class="players">${rows}</ul>
          <p class="note">${humans} player${humans > 1 ? 's' : ''} + ${s.cpuCount} CPU = ${humans + s.cpuCount} racers (max ${MAX_RACERS})</p>
          <h4>Your kart</h4><div class="chips" data-group="kart">${this.kartChips()}</div><p class="note">More karts and paints: Garage in the main menu.</p>
        </section>
        <section>${settings}</section>
      </div>
      <div class="lobby-actions">${actions}<button class="chip" data-act="leave">🚪 Leave room</button></div>
      <p class="note err" id="l-msg">${esc(this.message)}</p>
      <p class="note">🏁 Live race: the server runs the race and the CPU racers, and decides positions, laps and results. If you lose connection, the computer drives your kart until you return.</p>`;
  }
}
