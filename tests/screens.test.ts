import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';

const dom = new JSDOM('<!doctype html><body><div id="screens" class="hidden"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement });

const { Screens } = await import('../client/src/ui/Screens');
const { Profile } = await import('../client/src/game/Progress');

const profile = new Profile(dom.window.localStorage as any);
const log: string[] = [];
let setup = { mode: 'quick' as const, track: 0, cpu: 5, difficulty: 'normal', cupLength: 3 };
const host = {
  profile, maxCpu: 11, difficulties: ['easy', 'normal', 'hard'], isMobile: false,
  tracks: ['A', 'B', 'C', 'D', 'E'].map((n, i) => ({ icon: '🏁', name: 'Track ' + n, sky: '#aaccff', top: '#3366ff', laps: 3 })),
  canFullscreen: () => true, getSetup: () => ({ ...setup }), saveSetup: (s: any) => { setup = { ...s }; },
  onStartRace: (s: any) => log.push('start:' + JSON.stringify(s)),
  onOnline: (f: string) => log.push('online:' + f), onSettings: () => log.push('settings'), onFullscreen: () => log.push('full'),
  onScreen: (id: string) => log.push('screen:' + id), onGaragePreview: (k: number, p: number) => log.push(`preview:${k},${p}`),
  onLookChanged: () => log.push('look'), onName: (n: string) => log.push('name:' + n), toast: (m: string) => log.push('toast:' + m),
};
const s = new Screens(host as any);
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const click = (sel: string) => { const el = $(sel); assert.ok(el, 'missing ' + sel); el.click(); };
let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ok', name); };

t('main menu has every required entry', () => {
  s.show('main');
  const text = $('.scr-main').textContent!;
  for (const w of ['PLAY', 'Online Multiplayer', 'Create Room', 'Join Room', 'Quick Race', 'Championship', 'Time Trial', 'Kart Garage', 'Track Selection', 'Player Profile', 'Settings', 'Credits']) assert.ok(text.includes(w), w);
});
t('online buttons open the lobby with the right focus', () => {
  click('[data-act="online-create"]'); click('[data-act="online-join"]'); click('[data-act="online-any"]');
  assert.deepEqual(log.filter((l) => l.startsWith('online:')), ['online:create', 'online:join', 'online:any']);
});
t('play -> modes -> setup -> start', () => {
  click('.mm-play'); assert.equal(s.current, 'modes');
  click('[data-act="setup:champ"]'); assert.equal(s.current, 'setup');
  click('[data-track="3"]'); click('.chip[data-act="cpu+"]'); click('.chip[data-act="cpu+"]');
  click('.chips[data-group="diff"] .chip[data-i="2"]'); click('.chips[data-group="cup"] .chip[data-i="1"]');
  click('[data-act="start"]');
  const started = JSON.parse(log.filter((l) => l.startsWith('start:')).pop()!.slice(6));
  assert.deepEqual(started, { mode: 'champ', track: 3, cpu: 7, difficulty: 'hard', cupLength: 5 });
});
t('time trial hides CPU options', () => {
  s.show('main'); click('[data-act="setup:trial"]');
  assert.ok(!$('.scr-setup').textContent!.includes('CPU racers'));
  assert.ok($('.scr-setup').textContent!.includes('Time Trial'));
});
t('cpu count stays within 0..11', () => {
  s.show('main'); click('[data-act="setup:quick"]');
  for (let i = 0; i < 20; i++) click('[data-act="cpu+"]'); assert.equal(setup.cpu, 11);
  for (let i = 0; i < 20; i++) click('[data-act="cpu-"]'); assert.equal(setup.cpu, 0);
});
t('garage: locked kart cannot be bought without level/coins', () => {
  s.show('garage');
  click('[data-kart="3"]');
  assert.ok($('.g-right').textContent!.includes('Reach level 3'));
  assert.ok(!document.querySelector('[data-act="buy-kart"]'));
  assert.equal($('[data-act="equip"]').hasAttribute('disabled'), true);
});
t('garage: buy then equip', () => {
  profile.data.xp = 250; profile.data.coins = 1000; s.refresh();
  click('[data-kart="3"]'); click('[data-act="buy-kart"]');
  assert.ok(profile.ownsKart(3)); assert.equal(profile.coins, 700);
  click('[data-paint="1"]'); click('[data-act="equip"]');
  assert.equal(profile.data.kart, 3); assert.equal(profile.data.paint, 1);
  assert.ok(log.includes('look'));
  assert.ok($('[data-act="equip"]').textContent!.includes('Equipped'));
});
t('garage: preview toggles and arrows', () => {
  click('[data-demo="boost"]'); click('[data-act="next"]'); click('[data-act="prev"]');
  assert.ok(log.some((l) => l.startsWith('preview:')));
  assert.equal(document.querySelectorAll('.kart-row').length, 14);
  assert.equal(document.querySelectorAll('.swatch').length, 8);
});
t('profile: stats, name edit, two-step reset', () => {
  s.show('profile');
  assert.ok($('.scr-profile').textContent!.includes('Best laps'));
  const input = $('#p-name') as HTMLInputElement; input.value = 'Ace<b>'; input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.ok(log.some((l) => l.startsWith('name:')));
  click('[data-act="reset"]'); assert.ok(profile.ownsKart(3), 'first tap must not erase');
  click('[data-act="reset"]'); assert.ok(!profile.ownsKart(3)); assert.equal(profile.coins, 0);
});
t('daily challenges screen and main menu button', () => {
  s.show('main');
  assert.ok($('.daily-btn').textContent!.includes('0/3'));
  click('.daily-btn'); assert.equal(s.current, 'daily');
  assert.equal(document.querySelectorAll('.daily-card').length, 4);          // three challenges + the bonus
  assert.ok($('.scr-daily').textContent!.includes('New challenges in'));
  assert.ok(!$('.scr-daily').textContent!.includes('{track}'));
  click('.back'); assert.equal(s.current, 'main');
});
t('profile shows the badge collection', () => {
  s.show('profile');
  assert.equal(document.querySelectorAll('.badge').length, 17);
  profile.data.badges = ['win']; s.refresh();
  assert.equal(document.querySelectorAll('.badge.got').length, 1);
  assert.ok($('.badge-sec').textContent!.includes('1/17'));
});
t('buying a 5th kart toasts the Garage Owner badge', () => {
  profile.data.xp = 100000; profile.data.coins = 100000; profile.data.badges = [];
  s.show('garage');
  for (const k of [1, 2, 3, 4]) { click(`[data-kart="${k}"]`); click('[data-act="buy-kart"]'); }
  assert.ok(profile.data.badges.includes('karts5'));
  assert.ok(log.some((l) => l.startsWith('toast:🏅 Badge: Garage Owner')));
});
t('garage: Nitro tab lists the flames, forces the boost preview, buys and equips', () => {
  profile.reset(); profile.data.xp = 100000; profile.data.coins = 5000; log.length = 0;
  profile.data.badges = ['finish', 'win', 'podium10', 'races25', 'races100', 'cup', 'coins1000', 'records3', 'records5', 'karts5', 'paints5', 'level10', 'daily10', 'streak5', 'flames4', 'dread', 'online5'];   // keep badge coins out of the sum
  s.show('garage'); click('[data-tab="flame"]');
  assert.equal(document.querySelectorAll('.flame-row').length, 8);
  assert.ok(log.some((l) => l.startsWith('preview:') && l.endsWith('')), 'preview sent');
  click('[data-flame="4"]'); assert.ok($('.g-right').textContent!.includes('Rainbow'));
  assert.equal($('[data-act="equip"]').hasAttribute('disabled'), true);                    // not owned yet
  click('[data-act="buy-flame"]'); assert.ok(profile.ownsFlame(4)); assert.equal(profile.coins, 4400);
  click('[data-act="equip"]'); assert.equal(profile.data.flame, 4);
  assert.ok($('[data-act="equip"]').textContent!.includes('Equipped'));
  click('[data-tab="kart"]'); assert.ok($('.g-right').textContent!.includes('Buggy'));
});
t('credits and back navigation', () => { s.show('main'); click('[data-act="credits"]'); assert.equal(s.current, 'credits'); click('.back'); assert.equal(s.current, 'main'); });
t('hiding the screens empties them', () => { s.show('none'); assert.equal(document.getElementById('screens')!.innerHTML, ''); });
console.log(`${n} screen tests passed`);
