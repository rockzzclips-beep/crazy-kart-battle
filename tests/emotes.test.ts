import assert from 'node:assert/strict';
import { RoomLogic } from '../server/src/roomLogic';
import { parseClientMessage, EMOTE_COUNT, EMOTE_COOLDOWN_MS } from '../shared/protocol';

let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('  ok', name); };
const room = () => {
  const r = RoomLogic.create('ABCDE', 0);
  const j = (name: string, id: string) => r.join({ t: 'join', name, kart: 0 }, { newId: id, newToken: 't' + id, newTokenHash: 'h' + id, givenTokenHash: null }, 1000);
  j('Ann', 'a'.repeat(16)); j('Bob', 'b'.repeat(16));
  return r;
};
const A = 'a'.repeat(16), B = 'b'.repeat(16);

t('message validation', () => {
  assert.deepEqual(parseClientMessage('{"t":"emote","i":0}'), { t: 'emote', i: 0 });
  assert.ok(parseClientMessage(`{"t":"emote","i":${EMOTE_COUNT - 1}}`));
  for (const bad of ['{"t":"emote","i":12}', '{"t":"emote","i":-1}', '{"t":"emote","i":1.5}', '{"t":"emote","i":"1"}', '{"t":"emote"}', '{"t":"emote","i":0,"text":"hi"}'.replace(',"text":"hi"', ',"i":99')])
    assert.equal(parseClientMessage(bad), null, bad);
});
t('a member emote is broadcast to everyone with the sender name', () => {
  const r = room();
  const res = r.emote(A, 5, 5000);
  assert.equal(res.error, undefined);
  assert.equal(res.outs.length, 1);
  assert.deepEqual(res.outs[0], { to: '*', msg: { t: 'emote', pid: A, name: 'Ann', i: 5 } });
  assert.equal(res.changed, false);          // nothing to save
});
t('cooldown per player, not per room', () => {
  const r = room();
  assert.equal(r.emote(A, 1, 5000).error, undefined);
  assert.equal(r.emote(A, 2, 5000 + EMOTE_COOLDOWN_MS - 1)?.error?.code, 'rate');
  assert.equal(r.emote(B, 2, 5100).error, undefined);        // someone else is not blocked
  assert.equal(r.emote(A, 3, 5000 + EMOTE_COOLDOWN_MS).error, undefined);
});
t('a stranger cannot emote', () => {
  const r = room();
  const res = r.emote('c'.repeat(16), 1, 5000);
  assert.equal(res.error?.code, 'member'); assert.equal(res.outs.length, 0);
});
console.log(`${n} emote tests passed`);
