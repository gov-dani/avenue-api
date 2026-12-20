import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHEST_PRIZES, dailyFor, missionsFor, rollChest } from '../src/missions.js';

test('toda semana tem cinco missões, a de presença sempre primeiro', () => {
  for (let i = 2900; i < 2960; i++) {
    const list = missionsFor(i);
    assert.equal(list.length, 5);
    assert.equal(list[0]!.key, 'dias');
    assert.equal(new Set(list.map((m) => m.key)).size, 5);
  }
});

test('as missões giram: a semana seguinte não repete o mesmo conjunto', () => {
  const a = missionsFor(2950).map((m) => m.key).join();
  const b = missionsFor(2951).map((m) => m.key).join();
  assert.notEqual(a, b);
});

test('toda missão tem meta e XP positivos', () => {
  for (const m of missionsFor(2950)) {
    assert.ok(m.goal > 0 && m.xp > 0);
  }
});

test('todo dia tem três missões do dia diferentes, e cada dia deixa uma de fora', () => {
  const seen = new Set<string>();
  for (let i = 20000; i < 20004; i++) {
    const list = dailyFor(i);
    assert.equal(list.length, 3);
    assert.equal(new Set(list.map((m) => m.key)).size, 3);
    for (const m of list) assert.ok(m.goal > 0 && m.xp > 0);
    seen.add(list.map((m) => m.key).join());
  }
  assert.equal(seen.size, 4);
});

test('o baú sorteia só prêmios da tabela e respeita as pontas do sorteio', () => {
  const valid = new Set(CHEST_PRIZES.map((p) => p.xp));
  for (let i = 0; i < 200; i++) assert.ok(valid.has(rollChest()));
  assert.equal(rollChest(0), 25);
  assert.equal(rollChest(0.999), 90);
});
