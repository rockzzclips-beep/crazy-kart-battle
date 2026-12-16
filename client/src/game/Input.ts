type TouchKey = 'left' | 'right' | 'gas' | 'brake' | 'drift' | 'nitro' | 'jump' | 'item';

/**
 * Collects keyboard and touch input in one place.
 * The rest of the game only reads: throttle, brake, steer, drift, nitro, jump.
 * steer: +1 = left, -1 = right (matches the physics maths).
 */
export class Input {
  /** 0.5 (gentle) to 1.5 (sharp). A settings screen will change this in Phase 8. */
  steerSensitivity = 1;

  private keys = new Set<string>();
  private touch: Record<TouchKey, boolean> = {
    left: false, right: false, gas: false, brake: false, drift: false, nitro: false, jump: false, item: false,
  };
  private restartFlag = false;
  private muteFlag = false;
  private trackKey = -1;
  private kartFlag = false;
  private respawnFlag = false;
  private menuFlag = false;
  private prevItem = false;
  /** On phones the kart accelerates by itself (hold BRAKE to slow down). Saves a finger. */
  autoGas = false;

  constructor() {
    const typing = (e: KeyboardEvent): boolean => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
    };
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;          // typing a name or room code must not drive the kart
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyR') this.restartFlag = true;
        if (e.code === 'KeyM') this.muteFlag = true;
        if (e.code === 'KeyK') this.kartFlag = true;
        if (e.code === 'KeyX') this.respawnFlag = true;
        if (e.code === 'Escape' || e.code === 'KeyP') this.menuFlag = true;
        if (/^Digit[1-9]$/.test(e.code)) this.trackKey = Number(e.code.slice(5)) - 1;
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => { if (!typing(e)) this.keys.delete(e.code); });
    window.addEventListener('blur', () => this.keys.clear());
    this.bindTouchButtons();
  }

  private down(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  get throttle(): boolean {
    return this.down('KeyW', 'ArrowUp') || this.touch.gas || (this.autoGas && !this.brake);
  }
  get brake(): boolean { return this.down('KeyS', 'ArrowDown') || this.touch.brake; }
  get drift(): boolean { return this.down('Space') || this.touch.drift; }
  get nitro(): boolean { return this.down('ShiftLeft', 'ShiftRight') || this.touch.nitro; }
  get jump(): boolean { return this.down('KeyE') || this.touch.jump; }

  get steer(): number {
    const left = this.down('KeyA', 'ArrowLeft') || this.touch.left;
    const right = this.down('KeyD', 'ArrowRight') || this.touch.right;
    const raw = (left ? 1 : 0) - (right ? 1 : 0);
    return Math.max(-1, Math.min(1, raw * this.steerSensitivity));
  }

  consumeRestart(): boolean {
    const f = this.restartFlag;
    this.restartFlag = false;
    return f;
  }

  consumeMute(): boolean {
    const f = this.muteFlag;
    this.muteFlag = false;
    return f;
  }

  /** True once each time the item button (Q / Enter / ITEM) goes down. Call once per frame. */
  consumeItem(): boolean {
    const now = this.down('KeyQ', 'Enter') || this.touch.item;
    const edge = now && !this.prevItem;
    this.prevItem = now;
    return edge;
  }

  consumeMenu(): boolean {
    const f = this.menuFlag;
    this.menuFlag = false;
    return f;
  }

  /** Lets go of every key and button (used when the menu opens). */
  releaseAll(): void {
    this.keys.clear();
    (Object.keys(this.touch) as TouchKey[]).forEach((k) => { this.touch[k] = false; });
    document.querySelectorAll('[data-touch].pressed').forEach((el) => el.classList.remove('pressed'));
  }

  requestRespawn(): void { this.respawnFlag = true; }

  consumeRespawn(): boolean {
    const f = this.respawnFlag;
    this.respawnFlag = false;
    return f;
  }

  consumeKart(): boolean {
    const f = this.kartFlag;
    this.kartFlag = false;
    return f;
  }

  /** Returns the track number (0-based) if a number key was pressed, else -1. */
  consumeTrackKey(): number {
    const k = this.trackKey;
    this.trackKey = -1;
    return k;
  }

  static isTouchDevice(): boolean {
    return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  }

  /**
   * Touch buttons. Instead of trusting each button to report its own finger, we look at
   * EVERY finger currently on the screen and see which button is under it. This way
   * steering + gas + nitro + drift can all be held together (as far as the phone allows),
   * and sliding a finger from one button to another works too.
   */
  private bindTouchButtons(): void {
    const els = Array.from(document.querySelectorAll<HTMLElement>('[data-touch]'));
    const refresh = (touches: TouchList): void => {
      const active = new Set<TouchKey>();
      for (let i = 0; i < touches.length; i++) {
        const t = touches[i];
        const hit = document.elementFromPoint(t.clientX, t.clientY) as HTMLElement | null;
        const btn = hit?.closest<HTMLElement>('[data-touch]');
        if (btn) active.add(btn.dataset.touch as TouchKey);
      }
      for (const el of els) {
        const key = el.dataset.touch as TouchKey;
        const on = active.has(key);
        this.touch[key] = on;
        el.classList.toggle('pressed', on);
      }
    };
    const onControl = (e: Event): boolean => (e.target as HTMLElement | null)?.closest?.('[data-touch]') != null;

    window.addEventListener('touchstart', (e) => {
      refresh(e.touches);
      if (onControl(e) && e.cancelable) e.preventDefault();   // no ghost clicks, no scrolling
    }, { passive: false });
    const inMenu = (e: Event): boolean => (e.target as HTMLElement | null)?.closest?.('#menu, #results, #screens, #lobby') != null;
    window.addEventListener('touchmove', (e) => {
      refresh(e.touches);
      if (e.cancelable && !inMenu(e)) e.preventDefault();      // the menu must stay scrollable
    }, { passive: false });
    const end = (e: TouchEvent) => {
      refresh(e.touches);
      if (onControl(e) && e.cancelable) e.preventDefault();
    };
    window.addEventListener('touchend', end, { passive: false });
    window.addEventListener('touchcancel', end, { passive: false });

    // Mouse (for testing the touch layout on a PC)
    for (const el of els) {
      const key = el.dataset.touch as TouchKey;
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse') return;
        this.touch[key] = true; el.classList.add('pressed');
      });
      const up = (e: PointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        this.touch[key] = false; el.classList.remove('pressed');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointerleave', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }
}
