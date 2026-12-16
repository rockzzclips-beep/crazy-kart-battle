export interface MenuOptions {
  qualities: { id: string; label: string; description: string }[];
  recommendedQuality: string;
}

export interface MenuState {
  quality: string;
  autoGas: boolean;
  sensitivity: number;
  sfx: number;
  music: number;
  showFps: boolean;
  fullscreen: boolean;
  canFullscreen: boolean;
  isMobile: boolean;
}

export interface MenuHandlers {
  onQuality: (q: string) => void;
  onAutoGas: (on: boolean) => void;
  onSensitivity: (v: number) => void;
  onSfx: (v: number) => void;
  onMusic: (v: number) => void;
  onShowFps: (on: boolean) => void;
  onFullscreen: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onClose: () => void;
}

/** 'pause' = opened during a race. 'settings' = opened from the main menu. */
export type MenuContext = 'pause' | 'settings';

/** The pause menu. It is built from code so adding an option is a few lines. */
export class Menu {
  private readonly root = document.getElementById('menu')!;
  private open_ = false;
  private context: MenuContext = 'pause';
  private qualityInfo: Record<string, { label: string; description: string }> = {};

  constructor(private readonly opt: MenuOptions, private readonly h: MenuHandlers) {
    opt.qualities.forEach((q) => { this.qualityInfo[q.id] = q; });
    this.build();
  }

  get isOpen(): boolean { return this.open_; }

  open(context: MenuContext = 'pause'): void {
    this.context = context;
    this.root.classList.toggle('settings-only', context === 'settings');
    document.getElementById('m-title')!.textContent = context === 'pause' ? 'Paused' : 'Settings';
    document.getElementById('m-resume')!.textContent = context === 'pause' ? '▶ Resume' : '✔ Done';
    this.open_ = true;
    this.root.classList.remove('hidden');
  }

  close(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.root.classList.add('hidden');
    this.h.onClose();
  }

  toggle(): void {
    if (this.open_) this.close(); else this.open();
  }

  private chips(group: string, items: string[]): string {
    return `<div class="chips" data-group="${group}">` +
      items.map((t, i) => `<button class="chip" data-i="${i}">${t}</button>`).join('') + '</div>';
  }

  private build(): void {
    const o = this.opt;
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-head"><h2 id="m-title">Paused</h2><div class="chips"><button class="chip on" id="m-resume" data-act="close">▶ Resume</button></div></div>
        <div class="menu-grid">
          <section>
            <h4>Graphics quality</h4>
            ${this.chips('quality', o.qualities.map((q) => q.label))}
            <p class="note" id="m-qdesc"></p>
            <p class="note rec" id="m-qrec"></p>
            <label>Show FPS counter <input type="checkbox" id="m-fps"></label>
          </section>
          <section>
            <h4>Controls and sound</h4>
            <label id="m-autorow">Auto gas (phone) <input type="checkbox" id="m-auto"></label>
            <label>Steering <input type="range" id="m-sens" min="0.5" max="1.5" step="0.05"></label>
            <label>Effects <input type="range" id="m-sfx" min="0" max="1" step="0.05"></label>
            <label>Music <input type="range" id="m-music" min="0" max="1" step="0.05"></label>
            <h4>Screen</h4>
            <div class="chips"><button class="chip" id="m-full" data-act="fullscreen">⛶ Fullscreen</button><button class="chip race-only" data-act="restart">↻ Restart race</button><button class="chip race-only" data-act="quit">🏠 Quit to main menu</button></div>
            <p class="note" id="m-fsnote"></p>
          </section>
        </div>
      </div>`;

    this.root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act) {
        if (act === 'close') this.close();
        else if (act === 'fullscreen') this.h.onFullscreen();
        else if (act === 'restart') { this.h.onRestart(); this.close(); }
        else if (act === 'quit') { this.close(); this.h.onQuit(); }
        return;
      }
      const chip = t.closest<HTMLElement>('.chip[data-i]');
      const group = chip?.parentElement?.dataset.group;
      if (chip && group === 'quality') this.h.onQuality(o.qualities[Number(chip.dataset.i)].id);
    });
    // Clicking the dark area outside the card closes the menu
    this.root.addEventListener('click', (e) => { if (e.target === this.root) this.close(); });

    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    el<HTMLInputElement>('m-fps').addEventListener('change', (e) => this.h.onShowFps((e.target as HTMLInputElement).checked));
    el<HTMLInputElement>('m-auto').addEventListener('change', (e) => this.h.onAutoGas((e.target as HTMLInputElement).checked));
    el<HTMLInputElement>('m-sens').addEventListener('input', (e) => this.h.onSensitivity(Number((e.target as HTMLInputElement).value)));
    el<HTMLInputElement>('m-sfx').addEventListener('input', (e) => this.h.onSfx(Number((e.target as HTMLInputElement).value)));
    el<HTMLInputElement>('m-music').addEventListener('input', (e) => this.h.onMusic(Number((e.target as HTMLInputElement).value)));
  }

  /** Makes the menu show the current settings. */
  sync(s: MenuState): void {
    const mark = (group: string, index: number) => {
      this.root.querySelectorAll<HTMLElement>(`[data-group="${group}"] .chip`).forEach((c, i) => c.classList.toggle('on', i === index));
    };
    mark('quality', this.opt.qualities.findIndex((q) => q.id === s.quality));
    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const q = this.qualityInfo[s.quality];
    el('m-qdesc').textContent = q ? q.description : '';
    const rec = this.qualityInfo[this.opt.recommendedQuality];
    el('m-qrec').textContent = rec ? `Recommended for this device: ${rec.label}` : '';
    el<HTMLInputElement>('m-fps').checked = s.showFps;
    el<HTMLInputElement>('m-auto').checked = s.autoGas;
    el('m-autorow').style.display = s.isMobile ? '' : 'none';
    el<HTMLInputElement>('m-sens').value = String(s.sensitivity);
    el<HTMLInputElement>('m-sfx').value = String(s.sfx);
    el<HTMLInputElement>('m-music').value = String(s.music);
    el('m-full').textContent = s.fullscreen ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
    el('m-fsnote').textContent = s.canFullscreen ? ''
      : 'This browser cannot go fullscreen. On iPhone: tap Share, then "Add to Home Screen", and open the game from your home screen.';
  }
}
