import assert from 'node:assert/strict';
import { Profile, levelFromXp, xpForLevel, CUP_POINTS, pickDaily, dailyDef, DAILY_POOL, BADGES, dayKey } from '../client/src/game/Progress';
import { KART_DESIGNS, PAINTS } from '../client/src/game/KartModel';
import { FLAMES } from '../client/src/game/Flames';
import { KART_COUNT, PAINT_COUNT, FLAME_COUNT, LOOK_COUNT, makeLook, lookKart, lookPaint, lookFlame, parseClientMessage } from '../shared/protocol';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ok', name); };
const at = (day: string) => () => new Date(day + 'T12:00:00');
/** A profile on a fixed day with today's challenges already finished, so reward maths is not affected by them. */
const mk = (day = '2026-03-10'): Profile => {
  const p = new Profile(new Mem(), at(day));
  p.data.daily = { day, picks: p.data.daily.picks, progress: [1, 1, 1], done: [true, true, true], bonus: true };
  return p;
};
class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }

t('design/paint counts match the protocol', () => {
  assert.equal(KART_DESIGNS.length, KART_COUNT);
  assert.equal(PAINTS.length, PAINT_COUNT);
  assert.equal(FLAMES.length, FLAME_COUNT);
  assert.equal(new Set(KART_DESIGNS.map((d) => d.style)).size, KART_COUNT);
});
t('look codes round-trip (kart, paint and flame)', () => {
  const seen = new Set<number>();
  for (let k = 0; k < KART_COUNT; k++) for (let p = 0; p < PAINT_COUNT; p++) for (let f = 0; f < FLAME_COUNT; f++) {
    const l = makeLook(k, p, f);
    assert.ok(l >= 0 && l < LOOK_COUNT); seen.add(l);
    assert.equal(lookKart(l), k); assert.equal(lookPaint(l), p); assert.equal(lookFlame(l), f);
  }
  assert.equal(seen.size, LOOK_COUNT);              // every combination has its own number
});
t('kart order never changes (saved profiles store kart numbers)', () => {
  assert.deepEqual(KART_DESIGNS.slice(0, 10).map((d) => d.style), ['buggy', 'racer', 'cruiser', 'rocket', 'monster', 'bubble', 'wedge', 'pickup', 'hotrod', 'saucer']);
});
t('every kart is bought with coins at a level; only the starter is free', () => {
  assert.equal(KART_DESIGNS[0].cost, 0);
  KART_DESIGNS.slice(1).forEach((d) => { assert.ok(d.cost >= 100 && d.level >= 2, d.name); });
  const dread = KART_DESIGNS.find((d) => d.style === 'dreadcrown')!;
  assert.ok(KART_DESIGNS.every((d) => d === dread || (d.cost < dread.cost && d.level < dread.level)), 'Dreadcrown is the most expensive and the highest level');
  assert.ok(dread.cost >= 5000);
  assert.deepEqual(FLAMES.filter((f) => f.cost === 0).length, 1);
});
t('server accepts valid looks and rejects bad ones', () => {
  const ok = (kart: number) => parseClientMessage(JSON.stringify({ t: 'join', name: 'Ann', kart }));
  assert.ok(ok(0)); assert.ok(ok(LOOK_COUNT - 1));
  assert.equal(ok(LOOK_COUNT), null); assert.equal(ok(-1), null); assert.equal(ok(1.5), null);
  assert.equal(parseClientMessage(JSON.stringify({ t: 'profile', kart: 999 })), null);
});
t('levels', () => {
  assert.deepEqual(levelFromXp(0), { level: 1, into: 0, need: 100 });
  assert.equal(levelFromXp(100).level, 2);
  assert.equal(levelFromXp(99).level, 1);
  assert.equal(levelFromXp(100 + 150).level, 3);
  assert.equal(xpForLevel(3), 200);
  assert.equal(levelFromXp(1e9).level, 30);
});
t('fresh profile owns exactly the free items', () => {
  const p = mk();
  assert.deepEqual(p.data.karts, [0]);
  assert.deepEqual(p.data.paints, [0, 1, 2]);
  assert.deepEqual(p.data.flames, [0]);
  assert.equal(p.kartState(3), 'level');
});
t('buying needs level and coins', () => {
  const p = mk();
  p.data.coins = 1000;
  assert.equal(p.buyKart(3), false);        // level 3 needed
  p.data.xp = 250;                          // level 3
  assert.equal(p.kartState(3), 'buy');
  assert.equal(p.buyKart(3), true);
  assert.equal(p.coins, 700);
  assert.equal(p.buyKart(3), false);        // already owned
  p.data.coins = 10;
  assert.equal(p.kartState(4), 'level');
  p.data.xp = 1000; assert.equal(p.kartState(4), 'coins'); assert.equal(p.buyKart(4), false); assert.equal(p.coins, 10);
});
t('cannot select what you do not own', () => {
  const p = mk();
  assert.equal(p.selectLook(5, 0), false);
  assert.equal(p.selectLook(1, 2), false);   // Racer is not owned yet
  assert.equal(p.selectLook(0, 2), true);
  assert.equal(p.data.paint, 2);
});
t('saving and loading', () => {
  const m = new Mem();
  const a = new Profile(m);
  a.data.coins = 500; a.data.xp = 400; a.save(); a.buyKart(3); a.selectLook(3, 1);
  const b = new Profile(m);
  assert.equal(b.data.kart, 3); assert.equal(b.data.paint, 1); assert.ok(b.ownsKart(3));
  assert.equal(b.coins, a.coins);
});
t('damaged or tampered saves are repaired', () => {
  const m = new Mem();
  m.setItem('ckb.profile.v1', JSON.stringify({ coins: -5, xp: 'x', karts: [99, -1, 4.5, 7], paints: 'no', kart: 7, paint: 50, stats: { races: -2, bestLaps: { '0': 1, '1': 80, '2': 'a' } } }));
  const p = new Profile(m);
  assert.equal(p.coins, 0); assert.equal(p.data.xp, 0);
  assert.ok(p.data.karts.includes(0) && p.data.karts.includes(7));    // 7 survives, 99 does not
  assert.ok(!p.data.karts.includes(99));
  assert.equal(p.data.kart, 7); assert.equal(p.data.paint, 0);
  assert.equal(p.data.stats.races, 0);
  assert.deepEqual(p.data.stats.bestLaps, { '1': 80 });                // 1s lap rejected as impossible
  new Profile({ getItem: () => '{not json', setItem: () => { throw new Error('full'); } });
});
t('old coin total is carried over once', () => {
  const m = new Mem(); m.setItem('ckb.coins', '123');
  assert.equal(new Profile(m).coins, 123);
});
t('rewards: winning a full race', () => {
  const p = mk();
  const r = p.award({ mode: 'quick', place: 1, racers: 6, coinsCollected: 30, laps: 3, bestLap: 70, track: 0 });
  assert.equal(r.xp, 30 + 8 * 5 + 20); assert.equal(r.bonus, 40);
  assert.equal(r.extraCoins, 70);                      // First Finish (20) + First Win (50) badges
  assert.equal(r.coins, 70 + 70); assert.equal(p.coins, 70 + 70); assert.equal(p.data.stats.wins, 1); assert.equal(p.data.stats.podiums, 1);
  assert.equal(p.bestLap(0), 70);
});
t('rewards: last place still earns something, less than winning', () => {
  const a = mk(), b = mk();
  const w = a.award({ mode: 'quick', place: 1, racers: 6, coinsCollected: 0, laps: 3, bestLap: null, track: 0 });
  const l = b.award({ mode: 'quick', place: 6, racers: 6, coinsCollected: 0, laps: 3, bestLap: null, track: 0 });
  assert.ok(l.xp > 0 && l.xp < w.xp); assert.ok(l.bonus < w.bonus); assert.equal(b.data.stats.podiums, 0);
});
t('rewards: racing nobody earns little (no farming)', () => {
  const p = mk();
  const r = p.award({ mode: 'quick', place: 1, racers: 1, coinsCollected: 0, laps: 3, bestLap: null, track: 1 });
  assert.equal(r.xp, 15); assert.equal(r.bonus, 0); assert.equal(p.data.stats.wins, 0);
});
t('rewards: best-lap record only on improvement', () => {
  const p = mk();
  p.award({ mode: 'trial', place: 1, racers: 1, coinsCollected: 0, laps: 3, bestLap: 60, track: 2 });
  const slower = p.award({ mode: 'trial', place: 1, racers: 1, coinsCollected: 0, laps: 3, bestLap: 65, track: 2 });
  assert.equal(slower.record, false); assert.equal(p.bestLap(2), 60);
  const faster = p.award({ mode: 'trial', place: 1, racers: 1, coinsCollected: 0, laps: 3, bestLap: 58.5, track: 2 });
  assert.equal(faster.record, true); assert.equal(p.bestLap(2), 58.5); assert.ok(faster.notes.some((s) => s.includes('best lap')));
});
t('rewards: level-up lists what just unlocked', () => {
  const p = mk();
  p.data.xp = 95;
  const r = p.award({ mode: 'quick', place: 1, racers: 6, coinsCollected: 0, laps: 3, bestLap: null, track: 0 });
  assert.equal(r.levelBefore, 1); assert.ok(r.levelAfter >= 2);
  assert.ok(r.unlocked.some((s) => s.startsWith('Racer')));
});
t('championship bonus pays for the cup place', () => {
  const p = mk();
  const r = p.award({ mode: 'champ', place: 2, racers: 6, coinsCollected: 0, laps: 2, bestLap: null, track: 4, cupPlace: 1 });
  assert.ok(r.bonus >= 200); assert.equal(p.data.stats.cups, 1);
});
t('cup points table', () => { assert.equal(CUP_POINTS.length, 12); assert.equal(CUP_POINTS[0], 15); });

// ------------------------------------------------------------ daily challenges, streak, badges
const race = (p: Profile, o: Partial<Parameters<Profile['award']>[0]> = {}) =>
  p.award({ mode: 'quick', place: 1, racers: 6, coinsCollected: 0, laps: 3, bestLap: null, track: 0, ...o });
const fresh = (day: string, picks: string[]): Profile => {
  const p = new Profile(new Mem(), at(day));
  p.data.daily = { day, picks, progress: [0, 0, 0], done: [false, false, false], bonus: false };
  return p;
};
t('daily picks: same day = same challenges, one of each tier, valid ids', () => {
  assert.deepEqual(pickDaily('2026-05-01'), pickDaily('2026-05-01'));
  const seen = new Set<string>();
  for (let d = 1; d <= 28; d++) {
    const day = `2026-02-${String(d).padStart(2, '0')}`;
    const ids = pickDaily(day); seen.add(ids.join());
    assert.equal(ids.length, 3);
    assert.deepEqual(ids.map((i) => dailyDef(i).def.tier), ['easy', 'medium', 'hard']);
    ids.forEach((i) => assert.ok(DAILY_POOL.some((x) => x.id === i || (i.startsWith('track:') && x.id === 'track'))));
  }
  assert.ok(seen.size > 10, 'challenges should vary from day to day');
});
t('daily: progress, one-time payment and the all-three bonus', () => {
  const p = fresh('2026-03-10', ['races3', 'win1', 'coins100']);
  p.data.badges = BADGES.map((b) => b.id);                     // keep badge coins out of this test
  const r1 = race(p, { coinsCollected: 50 });
  assert.equal(r1.daily.length, 1); assert.equal(r1.daily[0].coins, 60);          // win1 (medium)
  assert.equal(p.coins, 50 + 40 /*place bonus*/ + 60);
  const r2 = race(p, { coinsCollected: 60 });
  assert.equal(r2.daily.length, 1); assert.equal(r2.daily[0].coins, 100);         // coins100 (hard)
  const r3 = race(p);
  assert.equal(r3.daily.length, 2);                                              // races3 + the bonus
  assert.equal(r3.daily[1].coins, 100);
  const r4 = race(p);
  assert.equal(r4.daily.length, 0);                                              // nothing is paid twice
  assert.deepEqual(p.dailyView().map((d) => d.done), [true, true, true]);
});
t('daily: a new day gives new challenges and clears progress', () => {
  let day = '2026-03-10';
  const m = new Mem();
  const a = new Profile(m, () => new Date(day + 'T23:00:00'));
  a.data.daily.progress = [2, 0, 0]; a.save();
  day = '2026-03-11';
  const b = new Profile(m, () => new Date(day + 'T08:00:00'));
  assert.equal(b.data.daily.day, '2026-03-11'); assert.deepEqual(b.data.daily.progress, [0, 0, 0]);
  assert.deepEqual(b.data.daily.picks, pickDaily('2026-03-11'));
});
t('daily: track challenge needs that track', () => {
  const p = fresh('2026-03-10', ['track:3', 'trial', 'record']);
  race(p, { track: 1 }); assert.equal(p.data.daily.done[0], false);
  const r = race(p, { track: 3 }); assert.equal(p.data.daily.done[0], true); assert.equal(r.daily[0].coins, 30);
});
t('daily: online and record challenges', () => {
  const p = fresh('2026-03-10', ['races3', 'online1', 'record']);
  race(p, { mode: 'online', bestLap: 70 });
  assert.equal(p.data.daily.done[1], true); assert.equal(p.data.stats.online, 1);
  race(p, { mode: 'trial', racers: 1, bestLap: 65 });          // improves 70 -> 65 = record
  assert.equal(p.data.daily.done[2], true);
});
t('streak: counts days in a row and pays a bonus from day 2', () => {
  const m = new Mem(); let day = '2026-03-10';
  const mkp = () => { const p = new Profile(m, at(day)); p.data.badges = BADGES.map((b) => b.id); return p; };
  let p = mkp(); let r = race(p); assert.equal(r.streak, 1); assert.equal(r.streakBonus, 0);
  r = race(p); assert.equal(r.streak, 1);                       // same day again: no change
  day = '2026-03-11'; p = mkp(); r = race(p); assert.equal(r.streak, 2); assert.equal(r.streakBonus, 20);
  day = '2026-03-12'; p = mkp(); r = race(p); assert.equal(r.streak, 3); assert.equal(r.streakBonus, 30);
  day = '2026-03-15'; p = mkp(); r = race(p); assert.equal(r.streak, 1); assert.equal(r.streakBonus, 0);   // missed days reset it
  assert.equal(dayKey(new Date(2026, 0, 5)), '2026-01-05');
});
t('badges: paid once, with coins', () => {
  const p = mk();
  const r = race(p);                                             // first race and first win
  assert.deepEqual(r.badges.map((b) => b.name).sort(), ['First Finish', 'First Win']);
  assert.equal(r.extraCoins, 70);
  const r2 = race(p); assert.equal(r2.badges.length, 0);
  assert.equal(p.takeNewBadges().length, 2); assert.equal(p.takeNewBadges().length, 0);
});
t('badges: buying karts and paints', () => {
  const p = mk(); p.data.xp = 100000; p.data.coins = 100000;
  p.buyKart(1); p.buyKart(2); p.buyKart(3); p.buyKart(4);      // owns 5 karts (1 free + 4)
  assert.ok(p.data.badges.includes('karts5'));
  p.buyPaint(3); p.buyPaint(4);
  assert.ok(p.data.badges.includes('paints5'));
});
t('badges: every badge has a unique id and can be reached', () => {
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length);
  const p = mk(); p.data.stats = { races: 100, wins: 5, podiums: 20, coinsEarned: 5000, cups: 1, online: 9, dailyDone: 12, bestLaps: { '0': 60, '1': 60, '2': 60, '3': 60, '4': 60 } };
  p.data.xp = 100000; p.data.streak.count = 6; p.data.karts = [0, 1, 2, 3, 4, 13]; p.data.paints = [0, 1, 2, 3, 4]; p.data.flames = [0, 1, 2, 3];
  assert.equal(p.checkBadges().length, BADGES.length);
});
t('damaged daily data is repaired', () => {
  const m = new Mem();
  m.setItem('ckb.profile.v1', JSON.stringify({ daily: { day: '2026-03-10', picks: ['nope', 1, 2], progress: 'x' }, streak: { last: 5, count: -3 }, badges: ['finish', 'hack', 7] }));
  const p = new Profile(m, at('2026-03-10'));
  assert.equal(p.data.daily.picks.length, 3); assert.ok(p.dailyView().every((d) => d.target > 0));
  assert.deepEqual(p.data.badges, ['finish']); assert.equal(p.data.streak.count, 0);
});
t('time to reset is under a day', () => {
  const p = new Profile(new Mem(), () => new Date('2026-03-10T18:30:00'));
  assert.deepEqual(p.timeToReset(), { hours: 5, minutes: 30 });
});

// ------------------------------------------------------------ nitro flames
t('flames: free one owned, others bought with level and coins', () => {
  const p = mk();
  assert.equal(p.flameState(0), 'owned'); assert.equal(p.flameState(1), 'level');
  assert.equal(p.buyFlame(1), false);
  p.data.xp = 100; p.data.coins = 100;                        // level 2, 100 coins: Ice Blast costs 150
  assert.equal(p.flameState(1), 'coins'); assert.equal(p.buyFlame(1), false); assert.equal(p.coins, 100);
  p.data.coins = 200;
  assert.equal(p.flameState(1), 'buy'); assert.equal(p.buyFlame(1), true); assert.equal(p.coins, 50);
  assert.equal(p.buyFlame(1), false); assert.ok(p.ownsFlame(1));
});
t('flames: cannot equip one you do not own; equipping keeps kart and paint', () => {
  const p = mk(); p.data.xp = 100000; p.data.coins = 100000;
  assert.equal(p.selectLook(0, 0, 4), false); assert.equal(p.data.flame, 0);
  p.buyFlame(4);
  assert.equal(p.selectLook(0, 1, 4), true); assert.equal(p.data.flame, 4); assert.equal(p.data.paint, 1);
  assert.equal(p.selectLook(0, 1), true); assert.equal(p.data.flame, 4);       // flame stays when not given
});
t('flames: saved and repaired', () => {
  const m = new Mem(); const a = new Profile(m, at('2026-03-10'));
  a.data.xp = 100000; a.data.coins = 5000; a.buyFlame(2); a.selectLook(0, 0, 2);
  const b = new Profile(m, at('2026-03-10')); assert.equal(b.data.flame, 2); assert.ok(b.ownsFlame(2));
  m.setItem('ckb.profile.v1', JSON.stringify({ flames: [99, -1, 3, 'x'], flame: 6 }));
  const c = new Profile(m, at('2026-03-10'));
  assert.deepEqual(c.data.flames, [0, 3]); assert.equal(c.data.flame, 0);       // 6 is not owned, so it falls back
  new Profile({ getItem: () => JSON.stringify({ kart: 5, karts: [0, 5] }), setItem: () => {} }, at('2026-03-10'));   // an old save without flames loads fine
});
t('flame and Dreadcrown badges', () => {
  const p = mk(); p.data.xp = 1000000; p.data.coins = 1000000;
  p.buyFlame(1); p.buyFlame(2); p.buyFlame(3);
  assert.ok(p.data.badges.includes('flames4'));
  assert.ok(!p.data.badges.includes('dread'));
  p.buyKart(13); assert.ok(p.data.badges.includes('dread'));
});
t('Dreadcrown needs level 15 and 5000 coins', () => {
  const p = mk(); p.data.xp = 100000; p.data.coins = 4999;     // level 15 reached, one coin short
  assert.equal(p.kartState(13), 'coins'); p.data.coins = 5000; assert.equal(p.kartState(13), 'buy');
  p.data.xp = 3000; assert.equal(p.kartState(13), 'level');
});
console.log(`${n} progression tests passed`);
