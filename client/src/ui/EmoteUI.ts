import { EMOTE_COOLDOWN_MS } from '@shared/protocol';
import { EMOTES } from '../game/Emotes';

export interface EmoteHost {
  send(i: number): void;
  level(): number;
  /** Plays a little pop when a message arrives. */
  onReceive?(): void;
}

/** The 💬 button, the pad of quick-chat messages and the short feed of what other players said. */
export class EmoteUI {
  private readonly btn = document.createElement('button');
  private readonly pad = document.createElement('div');
  private readonly feed = document.createElement('div');
  private active = false;
  private lastSent = 0;

  constructor(private readonly h: EmoteHost) {
    this.btn.id = 'emote-btn';
    this.btn.type = 'button';
    this.btn.textContent = '💬';
    this.btn.setAttribute('aria-label', 'Quick chat');
    this.pad.id = 'emote-pad';
    this.feed.id = 'emote-feed';
    for (const el of [this.btn, this.pad, this.feed]) { el.classList.add('hidden'); document.body.appendChild(el); }

    this.btn.addEventListener('click', () => this.togglePad());
    this.pad.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
      if (!b || b.disabled) return;
      const now = Date.now();
      if (now - this.lastSent < EMOTE_COOLDOWN_MS) return;
      this.lastSent = now;
      this.h.send(Number(b.dataset.i));
      this.pad.classList.add('hidden');
    });
  }

  /** Show the button only while you are in an online room. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.btn.classList.toggle('hidden', !on);
    if (!on) { this.pad.classList.add('hidden'); this.feed.classList.add('hidden'); this.feed.textContent = ''; }
  }

  private togglePad(): void {
    if (this.pad.classList.contains('hidden')) this.drawPad();
    this.pad.classList.toggle('hidden');
  }

  private drawPad(): void {
    const lv = this.h.level();
    this.pad.textContent = '';
    EMOTES.forEach((e, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.i = String(i);
      const locked = lv < e.level;
      b.disabled = locked;
      b.textContent = locked ? `🔒 Lv ${e.level}` : `${e.icon} ${e.text}`;
      this.pad.appendChild(b);
    });
  }

  /** Someone (maybe you) sent a message. Names are put in with textContent, so they can never run as HTML. */
  receive(name: string, i: number, mine: boolean): void {
    const e = EMOTES[i];
    if (!e || !this.active) return;
    this.feed.classList.remove('hidden');
    const line = document.createElement('div');
    line.className = 'emote-line' + (mine ? ' mine' : '');
    const ico = document.createElement('span');
    ico.className = 'e-ico';
    ico.textContent = e.icon;
    const who = document.createElement('b');
    who.textContent = name;
    line.append(ico, who, document.createTextNode(' ' + e.text));
    this.feed.appendChild(line);
    while (this.feed.childElementCount > 4) this.feed.firstElementChild?.remove();
    window.setTimeout(() => { line.remove(); if (!this.feed.childElementCount) this.feed.classList.add('hidden'); }, 5000);
    if (!mine) this.h.onReceive?.();
  }
}
