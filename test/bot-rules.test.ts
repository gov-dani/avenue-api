import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMANDS, dailyEmbed, drawRef, escapeMd, isOpen, profileEmbed, teamsEmbed } from '../src/bot-rules.js';
import type { Draw } from '../src/draw-rules.js';
import { eloFor } from '../src/elo.js';

const draw: Draw = {
  teams: [{ name: 'Time 1', players: [{ userId: 1, nick: 'ana' }, { userId: 2, nick: 'bia' }] }],
  reserves: [{ userId: 3, nick: 'caio' }],
};

test('nomes de pessoas não viram formatação, link nem menção', () => {
  assert.equal(escapeMd('[x](y) @everyone **a**'), '\\[x\\]\\(y\\) \\@everyone \\*\\*a\\*\\*');
});

test('comandos seguem o formato que o Discord aceita', () => {
  for (const c of COMMANDS) {
    assert.match(c.name, /^[a-z]{1,32}$/);
    assert.ok(c.description.length <= 100);
    for (const o of c.options ?? []) assert.ok(o.description.length <= 100);
  }
});

test('perfil sem AV9coins quando é de outra pessoa e sem link quando não foi criado', () => {
  const card = profileEmbed({ name: 'Ana', username: null, elo: eloFor(0), xp: 0, position: 9 });
  assert.ok(!card.description.includes('AV9coins'));
  assert.ok(!card.description.includes('ranking'));
  assert.equal(card.url, undefined);
});

test('/diario mostra as missões e o baú', () => {
  const card = dailyEmbed({
    checkinXp: 0,
    streak: 1,
    missions: [{ label: 'Curtir', progress: 1, goal: 3, xp: 20, done: false }],
    chest: { state: 'locked', reward: null },
    openedNow: false,
  });
  assert.match(card.description, /1\/3: Curtir/);
  assert.match(card.description, /1 dia\*\*/);
  assert.match(card.description, /Baú trancado/);
});

test('evento abre só dentro do prazo', () => {
  const now = new Date('2026-12-23T15:00:00Z');
  assert.ok(isOpen({ date: '2026-12-27' }, now));
  assert.ok(!isOpen({ date: '2026-12-22' }, now));
  assert.ok(!isOpen({ date: '2026-12-27', signupUntil: '2026-12-22' }, now));
  assert.ok(isOpen({ date: '2026-12-27', signupUrl: 'https://exemplo.com' }, now));
  assert.ok(!isOpen({ date: '2026-12-27', signupUrl: 'https://exemplo.com', signupUntil: '2026-12-22' }, now));
});

test('renomear time não repete o anúncio, trocar jogador sim', () => {
  const renamed = { ...draw, teams: [{ ...draw.teams[0]!, name: 'Os Bravos' }] };
  assert.equal(drawRef('copa', draw), drawRef('copa', renamed));
  assert.notEqual(drawRef('copa', draw), drawRef('copa', { ...draw, reserves: [] }));
  assert.ok(drawRef('a'.repeat(60), draw).length <= 100);
});

test('lista de times cabe no limite do Discord', () => {
  const many: Draw = {
    teams: Array.from({ length: 200 }, (_, i) => ({ name: `Time ${i}`, players: [{ userId: i, nick: 'x'.repeat(40) }] })),
    reserves: [],
  };
  const card = teamsEmbed('copa', 'Copa', many);
  assert.ok(card.description.length <= 4096);
  assert.match(card.description, /Ver todos os times/);
});
