import { formatTime } from '../utils/format';

/** What the HUD needs to know about the race (a solo RaceManager or an OnlineRace both fit). */
export interface RaceHudInfo {
  phase: 'countdown' | 'racing' | 'finished';
  countdownLeft: number;
  raceTime: number;
  currentLap: number;
  totalLaps: number;
  bestLap: number | null;
  lapTimes: number[];
}

export interface HudKartState {
  nitro: number;        // 0..100
  nitroActive: boolean;
  drifting: boolean;
  driftLevel: number;   // 0..2
  boosting: boolean;
}

/** One line of the live leaderboard / final standings. */
export interface BoardEntry {
  name: string;
  isPlayer: boolean;
  finished: boolean;
  time: number;
  color: number;
  dnf?: boolean;        // did not finish
}

export interface HudHandlers {
  onRestart: () => void;
  onMenu: () => void;
  onFullscreen: () => void;
  onAutoGas: () => void;
  onRespawn: () => void;
  onNext: () => void;
  onQuit: () => void;
}

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

/** Updates the HTML overlay (speed, lap, position, timer, nitro, leaderboard, results). */
export class Hud {
  private readonly speed = document.getElementById('hud-speed')!;
  private readonly lap = document.getElementById('hud-lap')!;
  private readonly pos = document.getElementById('hud-pos')!;
  private readonly time = document.getElementById('hud-time')!;
  private readonly best = document.getElementById('hud-best')!;
  private readonly center = document.getElementById('hud-center')!;
  private readonly nitroBar = document.querySelector('.hud-nitro')!;
  private readonly nitroFill = document.getElementById('hud-nitro-fill')!;
  private readonly drift = document.getElementById('hud-drift')!;
  private readonly board = document.getElementById('hud-board')!;
  private readonly results = document.getElementById('results')!;
  private readonly resultsTotal = document.getElementById('results-total')!;
  private readonly resultsLaps = document.getElementById('results-laps')!;
  private readonly standings = document.getElementById('results-standings')!;
  private readonly itemIcon = document.getElementById('item-icon')!;
  private readonly itemName = document.getElementById('item-name')!;
  private readonly itemBtn = document.getElementById('item-btn')!;
  private readonly coinsEl = document.getElementById('hud-coins')!;
  private readonly statusEl = document.getElementById('hud-status')!;
  private lastItem = '#';
  private lastCoins = -1;
  private lastStatus = '#';
  private shownResults = false;
  /** True while a menu is showing behind the demo race: the results card must stay hidden. */
  suppressResults = false;
  private touchWanted = false;
  private last = { speed: '', time: '', center: '', nitro: '', drift: '', board: '', standings: '', pos: '' };

  constructor(h: HudHandlers) {
    document.getElementById('hud')!.classList.remove('hidden');
    document.getElementById('restart-btn')!.addEventListener('click', h.onRestart);
    document.getElementById('next-btn')!.addEventListener('click', h.onNext);
    document.getElementById('quit-btn')!.addEventListener('click', h.onQuit);
    document.getElementById('menu-btn')!.addEventListener('click', h.onMenu);
    document.getElementById('full-btn')!.addEventListener('click', h.onFullscreen);
    document.getElementById('auto-btn')!.addEventListener('click', h.onAutoGas);
    document.getElementById('respawn-btn')!.addEventListener('click', h.onRespawn);
  }

  showTouchControls(show: boolean): void {
    this.touchWanted = show;
    document.getElementById('touch-controls')!.classList.toggle('hidden', !show);
  }

  /** The HUD and the touch buttons are only on screen while racing (not behind the menus). */
  setVisible(on: boolean): void {
    document.getElementById('hud')!.classList.toggle('hidden', !on);
    document.getElementById('touch-controls')!.classList.toggle('hidden', !on || !this.touchWanted);
    document.getElementById('touch-mini')!.style.display = on ? '' : 'none';
    if (!on) document.getElementById('online-banner')!.classList.add('hidden');
  }

  /** What the results card says and which buttons it offers. */
  setResultView(o: { title: string; again: boolean; againLabel: string; next: string | null; rewardsHtml: string; champHtml: string }): void {
    document.querySelector('#results h1')!.textContent = o.title;
    const again = document.getElementById('restart-btn')!;
    again.classList.toggle('hidden', !o.again);
    again.textContent = o.againLabel;
    const next = document.getElementById('next-btn')!;
    next.classList.toggle('hidden', o.next === null);
    if (o.next !== null) next.textContent = o.next;
    document.getElementById('results-rewards')!.innerHTML = o.rewardsHtml;
    document.getElementById('results-champ')!.innerHTML = o.champHtml;
  }

  setAutoGas(on: boolean): void {
    document.getElementById('auto-btn')!.textContent = `AUTO GAS: ${on ? 'ON' : 'OFF'}`;
  }

  /** Item slot, coin counter and effect timers (shield / magnet). */
  setPowerUps(icon: string, name: string, coins: number, status: string): void {
    const key = icon + name;
    if (key !== this.lastItem) {
      this.lastItem = key;
      this.itemIcon.textContent = icon || '—';
      this.itemName.textContent = name || 'No item';
      this.itemBtn.textContent = icon || 'ITEM';
    }
    if (coins !== this.lastCoins) { this.lastCoins = coins; this.coinsEl.textContent = `🪙 ${coins}`; }
    if (status !== this.lastStatus) { this.lastStatus = status; this.statusEl.textContent = status; }
  }

  /** Online race: the results button says "Back to lobby" and a banner explains the preview. */
  setOnline(on: boolean): void {
    document.getElementById('online-banner')!.classList.toggle('hidden', !on);
    document.getElementById('restart-btn')!.textContent = on ? 'Back to lobby' : 'Race again';
    document.getElementById('restart-btn')!.classList.remove('hidden');
    document.getElementById('next-btn')!.classList.add('hidden');
  }

  setFps(text: string | null): void {
    const el = document.getElementById('fps')!;
    el.classList.toggle('hidden', text === null);
    if (text !== null) el.textContent = text;
  }

  hideResults(): void {
    this.shownResults = false;
    this.results.classList.add('hidden');
  }

  update(race: RaceHudInfo, speedKmh: number, kart: HudKartState, board: BoardEntry[], place: number): void {
    // Only touch the DOM when something really changed (cheaper on phones).
    const s = String(Math.max(0, Math.round(speedKmh)));
    if (s !== this.last.speed) { this.speed.textContent = s; this.last.speed = s; }

    const t = formatTime(race.raceTime);
    if (t !== this.last.time) { this.time.textContent = t; this.last.time = t; }

    this.lap.textContent = `${Math.min(race.currentLap, race.totalLaps)}/${race.totalLaps}`;
    this.best.textContent = race.bestLap === null ? '--' : formatTime(race.bestLap);
    const p = `${place}/${board.length}`;
    if (p !== this.last.pos) { this.pos.textContent = p; this.last.pos = p; }

    const n = String(Math.round(kart.nitro));
    if (n !== this.last.nitro) { this.nitroFill.style.width = n + '%'; this.last.nitro = n; }
    this.nitroBar.classList.toggle('active', kart.nitroActive);

    let driftText = '';
    let driftLevel = '0';
    if (kart.drifting) {
      driftText = 'DRIFT ' + '★'.repeat(kart.driftLevel);
      driftLevel = String(kart.driftLevel);
    } else if (kart.boosting && !kart.nitroActive) {
      driftText = 'BOOST!';
      driftLevel = 'boost';
    }
    const dKey = driftText + driftLevel;
    if (dKey !== this.last.drift) {
      this.drift.textContent = driftText;
      this.drift.dataset.level = driftLevel;
      this.last.drift = dKey;
    }

    let c = '';
    if (race.phase === 'countdown') c = String(Math.ceil(race.countdownLeft));
    else if (race.phase === 'racing' && race.raceTime < 0.9) c = 'GO!';
    if (c !== this.last.center) { this.center.textContent = c; this.last.center = c; }

    this.updateBoard(board);

    if (race.phase === 'finished' && !this.suppressResults) {
      if (!this.shownResults) {
        this.shownResults = true;
        this.resultsTotal.textContent = formatTime(race.raceTime);
        const best = race.bestLap;
        this.resultsLaps.innerHTML = '';
        race.lapTimes.forEach((lt) => {
          const li = document.createElement('li');
          li.textContent = formatTime(lt) + (lt === best ? '  ★ best' : '');
          this.resultsLaps.appendChild(li);
        });
        this.results.classList.remove('hidden');
      }
      this.updateStandings(board);
    }
  }

  private updateBoard(board: BoardEntry[]): void {
    const shown = board.slice(0, 6);
    const me = board.findIndex((b) => b.isPlayer);
    let html = shown.map((b, i) => this.row(b, i + 1)).join('');
    if (me >= 6) html += '<li class="dots">…</li>' + this.row(board[me], me + 1);
    if (html !== this.last.board) { this.board.innerHTML = html; this.last.board = html; }
  }

  private row(b: BoardEntry, rank: number): string {
    return `<li class="${b.isPlayer ? 'me' : ''}"><span class="dot" style="background:${hex(b.color)}"></span>${rank}. ${b.name}</li>`;
  }

  private updateStandings(board: BoardEntry[]): void {
    const html = board.map((b, i) => {
      const t = b.finished ? formatTime(b.time) : b.dnf ? 'DNF' : 'racing…';
      return `<li class="${b.isPlayer ? 'me' : ''}"><span class="dot" style="background:${hex(b.color)}"></span>${b.name} <span class="t">${t}</span></li>`;
    }).join('');
    if (html !== this.last.standings) { this.standings.innerHTML = html; this.last.standings = html; }
  }
}
