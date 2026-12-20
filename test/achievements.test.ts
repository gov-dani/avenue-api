import assert from 'node:assert/strict';
import { test } from 'node:test';
import { achievementBadges, earnedKeys, type Stats } from '../src/achievement-rules.js';

const none: Stats = { views: 0, ageDays: 0, posts: 0, followers: 0, likesReceived: 0, photos: 0, events: 0, streak: 0, invites: 0 };

test('conta nova não ganha nada', () => {
  assert.deepEqual(earnedKeys(none), []);
});

test('cada marco libera a conquista certa', () => {
  assert.deepEqual(earnedKeys({ ...none, views: 500 }), ['visitas-500']);
  assert.deepEqual(earnedKeys({ ...none, views: 1000 }), ['visitas-500', 'visitas-1000']);
  assert.deepEqual(earnedKeys({ ...none, ageDays: 364 }), []);
  assert.deepEqual(earnedKeys({ ...none, ageDays: 365 }), ['um-ano']);
  assert.deepEqual(earnedKeys({ ...none, events: 5 }), ['evento-1', 'evento-5']);
  assert.deepEqual(earnedKeys({ ...none, streak: 6 }), []);
  assert.deepEqual(earnedKeys({ ...none, streak: 30 }), ['sequencia-7', 'sequencia-30']);
  assert.deepEqual(earnedKeys({ ...none, invites: 3 }), ['convites-3']);
});

test('vira badge com chave própria e ignora conquista desconhecida', () => {
  const [b, ...rest] = achievementBadges(['um-ano', 'inexistente']);
  assert.equal(rest.length, 0);
  assert.equal(b!.key, 'ach-um-ano');
  assert.ok(b!.color && b!.icon);
});
