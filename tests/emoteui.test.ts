import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement });
const { EmoteUI } = await import('../client/src/ui/EmoteUI');
const { EMOTES } = await import('../client/src/game/Emotes');

let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ok', name); };
const sent: number[] = []; let level = 1; let pops = 0;
const ui = new EmoteUI({ send: (i) => sent.push(i), level: () => level, onReceive: () => pops++ });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const hidden = (sel: string) => $(sel).classList.contains('hidden');

t('hidden until you are in a room', () => { assert.ok(hidden('#emote-btn')); ui.setActive(true); assert.ok(!hidden('#emote-btn')); });
t('pad lists all 12 and locks by level', () => {
  $('#emote-btn').click(); assert.ok(!hidden('#emote-pad'));
  const b = [...document.querySelectorAll<HTMLButtonElement>('#emote-pad button')];
  assert.equal(b.length, EMOTES.length);
  assert.equal(b.filter((x) => x.disabled).length, EMOTES.filter((e) => e.level > 1).length);
  assert.ok(b[0].textContent!.includes('Nice!'));
});
t('tapping sends the number and closes the pad', () => {
  document.querySelector<HTMLButtonElement>('#emote-pad button[data-i="3"]')!.click();
  assert.deepEqual(sent, [3]); assert.ok(hidden('#emote-pad'));
});
t('a second tap inside the cooldown is ignored', () => {
  $('#emote-btn').click(); document.querySelector<HTMLButtonElement>('#emote-pad button[data-i="2"]')!.click();
  assert.deepEqual(sent, [3]);
});
t('locked emotes follow your level', () => {
  const locked = () => [...document.querySelectorAll<HTMLButtonElement>('#emote-pad button')].filter((x) => x.disabled).length;
  for (const [lv, want] of [[5, EMOTES.filter((e) => e.level > 5).length], [10, 0]] as const) {
    level = lv; $('#emote-pad').classList.add('hidden'); $('#emote-btn').click();
    assert.equal(locked(), want);
  }
});
t('incoming messages: shown, escaped, capped at 4, mine highlighted', () => {
  ui.receive('<img src=x onerror=alert(1)>', 2, false);
  assert.equal(document.querySelectorAll('#emote-feed img').length, 0);          // never parsed as HTML
  assert.ok($('#emote-feed').textContent!.includes('<img src=x'));
  for (let i = 0; i < 6; i++) ui.receive('Bob', i, i === 5);
  assert.equal(document.querySelectorAll('.emote-line').length, 4);
  assert.ok($('.emote-line:last-child').classList.contains('mine'));
  assert.equal(pops, 6);                                                         // own messages make no pop
  ui.receive('X', 99, false); assert.equal(document.querySelectorAll('.emote-line').length, 4);   // unknown number ignored
});
t('leaving the room clears everything', () => { ui.setActive(false); assert.ok(hidden('#emote-btn')); assert.equal($('#emote-feed').textContent, ''); });
console.log(`${n} emote UI tests passed`);
