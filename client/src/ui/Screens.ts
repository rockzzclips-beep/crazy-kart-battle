import { sanitizeName } from '@shared/protocol';
import { KART_DESIGNS, PAINTS } from '../game/KartModel';
import { FLAMES } from '../game/Flames';
import { BADGES, DAILY_BONUS, levelFromXp, type Profile } from '../game/Progress';
import { formatTime } from '../utils/format';

export type SetupMode = 'quick' | 'trial' | 'champ';
export interface SetupState { mode: SetupMode; track: number; cpu: number; difficulty: string; cupLength: number }
export interface TrackInfo { icon: string; name: string; sky: string; top: string; laps: number }
export interface GarageDemo { brake: boolean; boost: boolean; drift: boolean }
export type ScreenId = 'main' | 'modes' | 'setup' | 'garage' | 'profile' | 'daily' | 'credits' | 'none';

export interface ScreensHost {
  profile: Profile;
  tracks: TrackInfo[];
  maxCpu: number;
  difficulties: string[];
  isMobile: boolean;
  canFullscreen(): boolean;
  getSetup(): SetupState;
  saveSetup(s: SetupState): void;
  onStartRace(s: SetupState): void;
  onOnline(focus: 'any' | 'create' | 'join'): void;
  onSettings(): void;
  onFullscreen(): void;
  onScreen(id: ScreenId): void;                                            // tells the game which scene to show behind
  onGaragePreview(kart: number, paint: number, flame: number, demo: GarageDemo): void;
  onLookChanged(): void;
  onName(name: string): void;
  toast(msg: string, ms?: number): void;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const MODE_TEXT: Record<SetupMode, { icon: string; name: string; blurb: string }> = {
  quick: { icon: '⚡', name: 'Quick Race', blurb: 'One track, CPU racers. Jump straight in.' },
  trial: { icon: '⏱️', name: 'Time Trial', blurb: 'Just you and the clock. No CPU, no items. Beat your best lap.' },
  champ: { icon: '🏆', name: 'Championship', blurb: 'A cup of races. Collect points and win the trophy.' },
};

/** The full-screen menus (main menu, modes, setup, garage, profile, credits). The race pause menu is separate (Menu.ts). */
export class Screens {
  private readonly root = document.getElementById('screens')!;
  private id: ScreenId = 'none';
  private setup: SetupState;
  private pk = 0;
  private pp = 0;
  private pf = 0;
  private tab: 'kart' | 'flame' = 'kart';
  private demo: GarageDemo = { brake: false, boost: false, drift: false };
  private confirmReset = false;

  constructor(private readonly h: ScreensHost) {
    this.setup = h.getSetup();
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('change', (e) => this.onChange(e));
  }

  get current(): ScreenId { return this.id; }

  show(id: ScreenId): void {
    this.id = id;
    this.confirmReset = false;
    this.root.classList.toggle('hidden', id === 'none');
    if (id === 'garage') { this.pk = this.h.profile.data.kart; this.pp = this.h.profile.data.paint; this.pf = this.h.profile.data.flame; this.tab = 'kart'; this.demo = { brake: false, boost: false, drift: false }; }
    if (id === 'setup') this.setup = this.h.getSetup();
    this.render();
    this.h.onScreen(id);
    if (id === 'garage') this.h.onGaragePreview(this.pk, this.pp, this.pf, this.demoNow());
  }

  /** Re-draws the current screen (for example after the profile changed). */
  refresh(): void { if (this.id !== 'none') this.render(); }

  // ------------------------------------------------------------------ drawing

  private render(): void {
    switch (this.id) {
      case 'main': this.root.innerHTML = this.main(); break;
      case 'modes': this.root.innerHTML = this.modes(); break;
      case 'setup': this.root.innerHTML = this.setupView(); break;
      case 'garage': this.root.innerHTML = this.garage(); break;
      case 'profile': this.root.innerHTML = this.profileView(); break;
      case 'daily': this.root.innerHTML = this.dailyView(); break;
      case 'credits': this.root.innerHTML = this.credits(); break;
      default: this.root.innerHTML = '';
    }
  }

  private playerCard(): string {
    const p = this.h.profile, lv = levelFromXp(p.data.xp);
    const name = this.currentName();
    const pct = lv.need ? Math.round((lv.into / lv.need) * 100) : 100;
    return `<button class="mm-card" data-go="profile" aria-label="Player profile">
      <span class="avatar" style="background:${hex(PAINTS[p.data.paint].body)}">${esc(name.slice(0, 1).toUpperCase())}<i>${lv.level}</i></span>
      <span class="mm-card-text"><b>${esc(name)}</b>
        <span class="xpbar"><span style="width:${pct}%"></span></span>
        <small>Level ${lv.level} · 🪙 ${p.coins}</small></span></button>`;
  }

  private dailyButton(): string {
    const p = this.h.profile;
    const done = p.dailyView().filter((d) => d.done).length;
    const streak = p.streakAlive();
    return `<button class="mm-card daily-btn${done < 3 ? ' hot' : ''}" data-go="daily" aria-label="Daily challenges">
      <span class="daily-ico">📅</span>
      <span class="mm-card-text"><b>Daily challenges</b><small>${done}/3 done${streak >= 2 ? ` · 🔥 ${streak} days` : ''}</small></span></button>`;
  }

  private dailyView(): string {
    const p = this.h.profile;
    const list = p.dailyView();
    const t = p.timeToReset();
    const streak = p.streakAlive();
    const cards = list.map((d) => {
      const text = d.text.replace('{track}', d.track !== undefined ? this.h.tracks[d.track]?.name ?? 'a track' : '');
      const pct = Math.round((d.progress / d.target) * 100);
      return `<div class="daily-card${d.done ? ' done' : ''}">
        <span class="daily-icon">${d.done ? '✅' : d.icon}</span>
        <div class="daily-body"><b>${esc(text)}</b>
          <span class="xpbar wide"><span style="width:${pct}%"></span></span>
          <small>${d.progress} / ${d.target}</small></div>
        <span class="daily-reward">${d.done ? 'Done!' : `+${d.coins} 🪙<br>+${d.xp} XP`}</span></div>`;
    }).join('');
    const bonus = p.data.daily.bonus;
    return `<div class="scr scr-daily"><div class="panel wide">
      <div class="panel-head">${this.back()}<h2>📅 Daily challenges</h2></div>
      <p class="note">New challenges in <b>${t.hours}h ${t.minutes}m</b>${streak >= 2 ? ` · 🔥 <b>${streak}-day streak</b>: a bonus on your first race each day` : ' · Race every day to build a streak bonus'}</p>
      <div class="daily-list">${cards}</div>
      <div class="daily-card bonus${bonus ? ' done' : ''}"><span class="daily-icon">${bonus ? '✅' : '🎁'}</span>
        <div class="daily-body"><b>Finish all three</b><small>Bonus reward</small></div>
        <span class="daily-reward">${bonus ? 'Done!' : `+${DAILY_BONUS.coins} 🪙<br>+${DAILY_BONUS.xp} XP`}</span></div>
      <p class="note">Challenges count races you finish in Quick Race, Time Trial, Championship and online. Rewards are paid when you finish the race.</p>
    </div></div>`;
  }

  private badgeToast(): void {
    const got = this.h.profile.takeNewBadges();
    if (got.length) this.h.toast(`🏅 Badge: ${got.map((b) => `${b.name} (+${b.coins} 🪙)`).join(', ')}`, 3500);
  }

  private currentName(): string {
    try { return sanitizeName(localStorage.getItem('ckb.name')) ?? 'Player'; } catch { return 'Player'; }
  }

  private main(): string {
    const b = (act: string, icon: string, label: string, cls = '') => `<button class="mm-btn ${cls}" data-act="${act}"><span>${icon}</span>${label}</button>`;
    return `<div class="scr scr-main">
      <div class="mm-left">
        <h1 class="logo"><span class="l1">CRAZY</span><span class="l2">KART</span><span class="l3">BATTLE</span></h1>
        <button class="mm-play" data-go="modes">▶ PLAY</button>
        <div class="mm-grid">
          ${b('online-any', '🌐', 'Online Multiplayer')}
          ${b('online-create', '➕', 'Create Room')}
          ${b('online-join', '🔑', 'Join Room')}
          ${b('setup:quick', '⚡', 'Quick Race')}
          ${b('setup:champ', '🏆', 'Championship')}
          ${b('setup:trial', '⏱️', 'Time Trial')}
          ${b('garage', '🛠️', 'Kart Garage')}
          ${b('setup:quick', '🗺️', 'Track Selection')}
          ${b('profile', '👤', 'Player Profile')}
          ${b('settings', '⚙️', 'Settings')}
          ${b('credits', 'ℹ️', 'Credits')}
          ${this.h.canFullscreen() ? b('fullscreen', '⛶', 'Fullscreen') : ''}
        </div>
      </div>
      <div class="mm-right">${this.playerCard()}${this.dailyButton()}</div>
    </div>`;
  }

  private back(to: ScreenId = 'main', label = '◀ Back'): string {
    return `<button class="chip back" data-go="${to}">${label}</button>`;
  }

  private modes(): string {
    const card = (act: string, icon: string, name: string, blurb: string) =>
      `<button class="mode-card" data-act="${act}"><span class="mode-icon">${icon}</span><b>${name}</b><small>${blurb}</small></button>`;
    return `<div class="scr scr-modes">
      <div class="panel wide">
        <div class="panel-head">${this.back()}<h2>Choose a mode</h2></div>
        <div class="mode-grid">
          ${(['quick', 'trial', 'champ'] as SetupMode[]).map((m) => card('setup:' + m, MODE_TEXT[m].icon, MODE_TEXT[m].name, MODE_TEXT[m].blurb)).join('')}
          ${card('online-any', '🌐', 'Online Multiplayer', 'Race friends in a private room with a code. The host can add CPU racers too.')}
        </div>
      </div></div>`;
  }

  private setupView(): string {
    const s = this.setup, m = MODE_TEXT[s.mode];
    const tracks = this.h.tracks.map((t, i) => {
      const best = this.h.profile.bestLap(i);
      return `<button class="track-card${i === s.track ? ' on' : ''}" data-track="${i}" style="--a:${t.top};--b:${t.sky}">
        <span class="t-icon">${t.icon}</span><b>${esc(t.name)}</b>
        <small>${best === null ? 'No time yet' : '★ ' + formatTime(best)}</small></button>`;
    }).join('');
    const chips = (group: string, items: string[], on: number) =>
      `<div class="chips" data-group="${group}">${items.map((x, i) => `<button class="chip${i === on ? ' on' : ''}" data-i="${i}">${x}</button>`).join('')}</div>`;
    const racing = s.mode !== 'trial';
    const cupRaces = Math.min(s.cupLength, this.h.tracks.length);
    const field = s.cpu + 1;
    return `<div class="scr scr-setup">
      <div class="panel wide">
        <div class="panel-head">${this.back('modes')}<h2>${m.icon} ${m.name}</h2></div>
        <div class="setup-grid">
          <section>
            <h4>${s.mode === 'champ' ? 'First track' : 'Track'}</h4>
            <div class="track-list">${tracks}</div>
          </section>
          <section class="setup-side">
            <p class="note">${m.blurb}</p>
            ${racing ? `<h4>CPU racers: <b>${s.cpu}</b> (${field} karts in the race)</h4>
              <div class="chips"><button class="chip" data-act="cpu-">− fewer</button><button class="chip" data-act="cpu+">+ more</button></div>
              <h4>CPU difficulty</h4>
              ${chips('diff', this.h.difficulties.map((d) => d[0].toUpperCase() + d.slice(1)), this.h.difficulties.indexOf(s.difficulty))}` : ''}
            ${s.mode === 'champ' ? `<h4>Cup length</h4>${chips('cup', ['Short · 3 races', 'Grand Prix · 5 races'], s.cupLength >= 5 ? 1 : 0)}
              <p class="note">${cupRaces} races, 2 laps each. Points: 15, 12, 10, 8, 6, 5… Positions of karts still racing when you finish are judged by distance.</p>` : ''}
            ${s.mode === 'trial' ? '<p class="note">Your best lap on each track is saved in your profile.</p>' : ''}
            <button class="big-btn start" data-act="start">🏁 Start</button>
          </section>
        </div>
      </div></div>`;
  }

  private garage(): string {
    const p = this.h.profile;
    const d = KART_DESIGNS[this.pk], pt = PAINTS[this.pp];
    const ks = p.kartState(this.pk), ps = p.paintState(this.pp);
    const fs = p.flameState(this.pf), fl = FLAMES[this.pf];
    const equipped = p.data.kart === this.pk && p.data.paint === this.pp && p.data.flame === this.pf;
    const canEquip = ks === 'owned' && ps === 'owned' && fs === 'owned' && !equipped;
    const kartBtn = ks === 'owned' ? '<button class="chip on" disabled>✔ Kart owned</button>'
      : ks === 'buy' ? `<button class="chip buy" data-act="buy-kart">Buy kart 🪙${d.cost}</button>`
      : ks === 'coins' ? `<button class="chip" disabled>Need 🪙${d.cost} (you have ${p.coins})</button>`
      : `<button class="chip" disabled>🔒 Reach level ${d.level}</button>`;
    const paintBtn = ps === 'owned' ? '<button class="chip on" disabled>✔ Paint owned</button>'
      : ps === 'buy' ? `<button class="chip buy" data-act="buy-paint">Buy paint 🪙${pt.cost}</button>`
      : ps === 'coins' ? `<button class="chip" disabled>Need 🪙${pt.cost} (you have ${p.coins})</button>`
      : `<button class="chip" disabled>🔒 Reach level ${pt.level}</button>`;
    const flameBtn = fs === 'owned' ? '<button class="chip on" disabled>✔ Flame owned</button>'
      : fs === 'buy' ? `<button class="chip buy" data-act="buy-flame">Buy flame 🪙${fl.cost}</button>`
      : fs === 'coins' ? `<button class="chip" disabled>Need 🪙${fl.cost} (you have ${p.coins})</button>`
      : `<button class="chip" disabled>🔒 Reach level ${fl.level}</button>`;
    const flameRows = FLAMES.map((f, i) => {
      const st = p.flameState(i);
      const tag = st === 'owned' ? (p.data.flame === i ? 'In use' : '✔') : st === 'level' ? `🔒 Lv ${f.level}` : `🪙${f.cost}`;
      return `<button class="flame-row${i === this.pf ? ' on' : ''}" data-flame="${i}"><span class="fdot" style="--a:${hex(f.outer)};--b:${hex(f.core)}"></span><b>${esc(f.name)}</b><small>${tag}</small></button>`;
    }).join('');
    const list = KART_DESIGNS.map((k, i) => {
      const st = p.kartState(i);
      const tag = st === 'owned' ? (p.data.kart === i ? 'In use' : '✔') : st === 'level' ? `🔒 Lv ${k.level}` : `🪙${k.cost}`;
      return `<button class="kart-row${i === this.pk ? ' on' : ''}" data-kart="${i}"><b>${esc(k.name)}</b><small>${tag}</small></button>`;
    }).join('');
    const sw = PAINTS.map((q, i) => {
      const st = p.paintState(i);
      return `<button class="swatch${i === this.pp ? ' on' : ''}${st === 'owned' ? '' : ' locked'}" data-paint="${i}" title="${esc(q.name)}" style="--c:${hex(q.body)};--d:${hex(q.accent)}">${st === 'owned' ? '' : '🔒'}</button>`;
    }).join('');
    const tog = (k: keyof GarageDemo, label: string) => `<button class="chip${this.demo[k] ? ' on' : ''}" data-demo="${k}">${label}</button>`;
    return `<div class="scr scr-garage">
      <div class="g-left panel">
        <div class="panel-head">${this.back()}<h2>Garage</h2></div>
        <div class="kart-list">${list}</div>
      </div>
      <div class="g-mid">
        <div class="g-coins">🪙 ${p.coins} · Level ${p.level}</div>
        <div class="g-bottom">
          <button class="chip big" data-act="prev">◀</button>
          ${tog('brake', '🛑 Brake lights')}${tog('boost', '🔥 Boost')}${tog('drift', '🌀 Drift')}
          <button class="chip big" data-act="next">▶</button>
        </div>
      </div>
      <div class="g-right panel">
        <div class="g-tabs">
          <button class="chip${this.tab === 'kart' ? ' on' : ''}" data-tab="kart">🏎️ Kart</button>
          <button class="chip${this.tab === 'flame' ? ' on' : ''}" data-tab="flame">🔥 Nitro</button>
        </div>
        ${this.tab === 'kart' ? `
        <h3>${esc(d.name)}</h3>
        <p class="note">${esc(d.blurb)}<br>All karts handle the same, so races stay fair.</p>
        ${kartBtn}
        <h4>Paint: ${esc(pt.name)}</h4>
        <div class="swatches">${sw}</div>
        ${paintBtn}` : `
        <h3>${esc(fl.name)}</h3>
        <p class="note">${esc(fl.blurb)} Other players see your flame too.</p>
        ${flameBtn}
        <div class="flame-list">${flameRows}</div>`}
        <button class="big-btn equip" data-act="equip" ${canEquip ? '' : 'disabled'}>${equipped ? '✔ Equipped' : 'Equip'}</button>
      </div></div>`;
  }

  private profileView(): string {
    const p = this.h.profile, s = p.data.stats, lv = levelFromXp(p.data.xp);
    const pct = lv.need ? Math.round((lv.into / lv.need) * 100) : 100;
    const rate = s.races ? Math.round((s.wins / s.races) * 100) : 0;
    const stat = (label: string, v: string | number) => `<div class="stat"><b>${v}</b><small>${label}</small></div>`;
    const laps = this.h.tracks.map((t, i) => {
      const b = p.bestLap(i);
      return `<li><span>${t.icon} ${esc(t.name)}</span><b>${b === null ? '--' : formatTime(b)}</b></li>`;
    }).join('');
    return `<div class="scr scr-profile">
      <div class="panel wide">
        <div class="panel-head">${this.back()}<h2>Player profile</h2></div>
        <div class="setup-grid">
          <section>
            <div class="who">
              <span class="avatar big" style="background:${hex(PAINTS[p.data.paint].body)}">${esc(this.currentName().slice(0, 1).toUpperCase())}<i>${lv.level}</i></span>
              <div class="who-text"><input id="p-name" class="text-in" maxlength="16" autocomplete="off" value="${esc(this.currentName())}" aria-label="Your name">
              <div class="xpbar wide"><span style="width:${pct}%"></span></div>
              <small>Level ${lv.level} · ${lv.need ? `${lv.into}/${lv.need} XP to level ${lv.level + 1}` : 'max level'}</small></div>
            </div>
            <div class="stats">
              ${stat('Coins', '🪙 ' + p.coins)}${stat('Races', s.races)}${stat('Wins', s.wins)}${stat('Podiums', s.podiums)}
              ${stat('Win rate', rate + '%')}${stat('Coins earned', s.coinsEarned)}${stat('Karts owned', `${p.data.karts.length}/${KART_DESIGNS.length}`)}${stat('Cups won', s.cups)}
            </div>
          </section>
          <section>
            <h4>Best laps</h4>
            <ul class="laps">${laps}</ul>
            <button class="chip" data-act="reset">${this.confirmReset ? '⚠️ Tap again to erase everything' : 'Reset progress'}</button>
            <p class="note">Your profile is saved in this browser only. Clearing the browser data erases it.</p>
          </section>
          <section class="badge-sec">
            <h4>Badges: ${p.data.badges.length}/${BADGES.length}</h4>
            <div class="badges">${BADGES.map((b) => {
              const own = p.data.badges.includes(b.id);
              return `<div class="badge${own ? ' got' : ''}" title="${esc(b.how)}"><span>${own ? b.icon : '🔒'}</span><b>${esc(b.name)}</b><small>${own ? `+${b.coins} 🪙 earned` : esc(b.how)}</small></div>`;
            }).join('')}</div>
          </section>
        </div>
      </div></div>`;
  }

  private credits(): string {
    return `<div class="scr scr-credits"><div class="panel wide">
      <div class="panel-head">${this.back()}<h2>Credits</h2></div>
      <p class="note big">Crazy Kart Battle was made by <b>Roshan</b>, with code written together with Claude.</p>
      <ul class="credit-list">
        <li><b>Graphics:</b> every kart, track and effect is built by code with Three.js (MIT licence).</li>
        <li><b>Sound and music:</b> generated by code with the browser's Web Audio. No audio files.</li>
        <li><b>Online play:</b> Cloudflare Workers and Durable Objects, on the free plan.</li>
        <li><b>Tools:</b> TypeScript and Vite.</li>
        <li>No copyrighted game assets are used.</li>
      </ul></div></div>`;
  }

  // ------------------------------------------------------------------ input

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    const go = t.closest<HTMLElement>('[data-go]')?.dataset.go as ScreenId | undefined;
    if (go) { this.show(go); return; }

    const trackBtn = t.closest<HTMLElement>('[data-track]');
    if (trackBtn) { this.setup.track = Number(trackBtn.dataset.track); this.h.saveSetup(this.setup); this.render(); return; }

    const tabBtn = t.closest<HTMLElement>('[data-tab]');
    if (tabBtn) { this.tab = tabBtn.dataset.tab === 'flame' ? 'flame' : 'kart'; this.preview(); return; }
    const flameBtn = t.closest<HTMLElement>('[data-flame]');
    if (flameBtn) { this.pf = Number(flameBtn.dataset.flame); this.preview(); return; }
    const kartBtn = t.closest<HTMLElement>('[data-kart]');
    if (kartBtn) { this.pk = Number(kartBtn.dataset.kart); this.preview(); return; }
    const paintBtn = t.closest<HTMLElement>('[data-paint]');
    if (paintBtn) { this.pp = Number(paintBtn.dataset.paint); this.preview(); return; }
    const demoBtn = t.closest<HTMLElement>('[data-demo]');
    if (demoBtn) { const k = demoBtn.dataset.demo as keyof GarageDemo; this.demo[k] = !this.demo[k]; this.preview(); return; }

    const chip = t.closest<HTMLElement>('.chip[data-i]');
    const group = chip?.parentElement?.dataset.group;
    if (chip && group) {
      const i = Number(chip.dataset.i);
      if (group === 'diff') this.setup.difficulty = this.h.difficulties[i];
      else if (group === 'cup') this.setup.cupLength = i === 1 ? 5 : 3;
      this.h.saveSetup(this.setup);
      this.render();
      return;
    }

    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act || (t.closest('button') as HTMLButtonElement | null)?.disabled) return;
    const p = this.h.profile;
    switch (act) {
      case 'cpu+': this.setup.cpu = Math.min(this.h.maxCpu, this.setup.cpu + 1); this.h.saveSetup(this.setup); this.render(); break;
      case 'cpu-': this.setup.cpu = Math.max(0, this.setup.cpu - 1); this.h.saveSetup(this.setup); this.render(); break;
      case 'start': this.h.saveSetup(this.setup); this.h.onStartRace({ ...this.setup }); break;
      case 'online-any': case 'online-create': case 'online-join': this.h.onOnline(act.slice(7) as 'any' | 'create' | 'join'); break;
      case 'settings': this.h.onSettings(); break;
      case 'fullscreen': this.h.onFullscreen(); break;
      case 'garage': this.show('garage'); break;
      case 'profile': this.show('profile'); break;
      case 'credits': this.show('credits'); break;
      case 'prev': this.pk = (this.pk + KART_DESIGNS.length - 1) % KART_DESIGNS.length; this.preview(); break;
      case 'next': this.pk = (this.pk + 1) % KART_DESIGNS.length; this.preview(); break;
      case 'buy-kart':
        if (p.buyKart(this.pk)) { this.h.toast(`${KART_DESIGNS[this.pk].name} is yours!`); this.badgeToast(); this.preview(); }
        break;
      case 'buy-paint':
        if (p.buyPaint(this.pp)) { this.h.toast(`${PAINTS[this.pp].name} paint is yours!`); this.badgeToast(); this.preview(); }
        break;
      case 'buy-flame':
        if (p.buyFlame(this.pf)) { this.h.toast(`${FLAMES[this.pf].name} flame is yours!`); this.badgeToast(); this.preview(); }
        break;
      case 'equip':
        if (p.selectLook(this.pk, this.pp, this.pf)) { this.h.onLookChanged(); this.h.toast('Equipped!'); this.render(); }
        break;
      case 'reset':
        if (!this.confirmReset) { this.confirmReset = true; this.render(); }
        else { p.reset(); this.confirmReset = false; this.h.onLookChanged(); this.h.toast('Progress erased.'); this.render(); }
        break;
      default:
        if (act.startsWith('setup:')) { this.setup.mode = act.slice(6) as SetupMode; this.h.saveSetup(this.setup); this.show('setup'); }
    }
  }

  private onChange(e: Event): void {
    const t = e.target as HTMLInputElement;
    if (t.id === 'p-name') {
      const n = sanitizeName(t.value);
      if (n) { this.h.onName(n); t.value = n; this.h.toast('Name saved.', 1500); } else t.value = this.currentName();
    }
  }

  private preview(): void {
    this.render();
    this.h.onGaragePreview(this.pk, this.pp, this.pf, this.demoNow());
  }

  /** On the Nitro tab the preview always shows the flame. */
  private demoNow(): GarageDemo { return this.tab === 'flame' ? { ...this.demo, boost: true } : this.demo; }
}
