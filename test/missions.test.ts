import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHAIN, CHEST_PRIZES, COOP, EPICS, ROTATING, SEASONS, activeSeason, coopFor, coopTarget, dailyFor, missionsFor, rollChest } from '../src/missions.js';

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

// Toda métrica tem fonte de contagem: Record<Metric, Source> em progress.ts garante isso na compilação
test('as missões que giram não se repetem na lista', () => {
  assert.equal(new Set(ROTATING).size, ROTATING.length);
});

test('com a lista maior, cada semana ainda traz quatro missões que giram e todas aparecem ao longo do ciclo', () => {
  const seen = new Set<string>();
  for (let i = 2900; i < 2900 + ROTATING.length; i++) for (const m of missionsFor(i)) seen.add(m.key);
  assert.equal(seen.size, ROTATING.length + 1);
});

test('a cadeia de boas-vindas tem passos únicos, com meta e prêmio', () => {
  assert.equal(new Set(CHAIN.map((q) => q.id)).size, CHAIN.length);
  for (const q of CHAIN) assert.ok(q.goal > 0 && q.xp > 0);
});

test('as épicas e as temporadas têm ids únicos e prêmio positivo', () => {
  assert.equal(new Set(EPICS.map((q) => q.id)).size, EPICS.length);
  for (const q of EPICS) assert.ok(q.goal > 0 && q.xp > 0 && (q.coins ?? 0) > 0);
  for (const s of SEASONS) {
    assert.ok(s.from < s.to);
    assert.equal(new Set(s.quests.map((q) => q.id)).size, s.quests.length);
    assert.ok(s.bonus.xp > 0);
  }
});

test('a temporada vale do primeiro dia até o dia anterior ao fim', () => {
  const natal = SEASONS[0]!;
  assert.equal(activeSeason(natal.from)?.key, natal.key);
  assert.equal(activeSeason('2027-01-02')?.key, natal.key);
  assert.equal(activeSeason(natal.to), undefined);
  assert.equal(activeSeason('2026-12-17'), undefined);
});

test('a meta da comunidade gira por semana e nunca fica sem meta', () => {
  assert.notEqual(coopFor(2950).id, coopFor(2951).id);
  assert.equal(coopFor(-1).id, COOP[COOP.length - 1]!.id);
});

test('a meta da comunidade cresce com as pessoas ativas, tem piso e vai de 5 em 5', () => {
  const posts = COOP.find((g) => g.id === 'posts')!;
  assert.equal(coopTarget(posts, 0), posts.min);
  assert.equal(coopTarget(posts, 10), posts.min);
  assert.equal(coopTarget(posts, 100), 200);
  assert.equal(coopTarget(posts, 101) % 5, 0);
  assert.ok(coopTarget(posts, 500) > coopTarget(posts, 100));
});
