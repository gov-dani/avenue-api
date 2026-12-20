import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TIERS, eloFor } from '../src/elo.js';

test('quem começa está no Ferro 1, sem pontos', () => {
  const e = eloFor(0);
  assert.equal(e.name, 'Ferro 1');
  assert.equal(e.division, 1);
  assert.equal(e.points, 0);
  assert.equal(e.next, 'Ferro 2');
});

test('XP negativo ou quebrado vale como zero ou arredonda para baixo', () => {
  assert.equal(eloFor(-50).xp, 0);
  assert.equal(eloFor(99.9).xp, 99);
});

test('cada patamar começa no XP combinado, na divisão 1', () => {
  for (const t of TIERS.slice(0, -1)) {
    const e = eloFor(t.from);
    assert.equal(e.tier, t.key);
    assert.equal(e.division, 1);
  }
  assert.equal(eloFor(299).name, 'Ferro 3');
  assert.equal(eloFor(300).name, 'Bronze 1');
});

test('as três divisões dividem o patamar em faixas iguais', () => {
  // Bronze vai de 300 a 800: faixas de ~167
  assert.equal(eloFor(300).name, 'Bronze 1');
  assert.equal(eloFor(466).name, 'Bronze 1');
  assert.equal(eloFor(467).name, 'Bronze 2');
  assert.equal(eloFor(634).name, 'Bronze 3');
  assert.equal(eloFor(799).name, 'Bronze 3');
});

test('o progresso e os pontos andam dentro da divisão e nunca passam de 99', () => {
  const e = eloFor(1000);
  assert.ok(e.progress > 0 && e.progress < 1);
  assert.ok(e.points >= 0 && e.points <= 99);
  assert.equal(eloFor(14999).points <= 99, true);
});

test('o índice só cresce com o XP', () => {
  let last = -1;
  for (let xp = 0; xp <= 16000; xp += 25) {
    const { index } = eloFor(xp);
    assert.ok(index >= last, `índice caiu em ${xp}`);
    last = index;
  }
});

test('Radiante é o topo: sem divisão, sem próximo', () => {
  const e = eloFor(15000);
  assert.equal(e.name, 'Radiante');
  assert.equal(e.division, 0);
  assert.equal(e.next, null);
  assert.equal(e.ceil, null);
  assert.equal(eloFor(99999).name, 'Radiante');
});

test('a última divisão de um patamar aponta para a primeira do próximo', () => {
  assert.equal(eloFor(299).next, 'Bronze 1');
  assert.equal(eloFor(10499).next, 'Imortal 1');
  assert.equal(eloFor(14999).next, 'Radiante');
});
