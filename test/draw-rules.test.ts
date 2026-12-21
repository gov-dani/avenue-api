import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawTeams, type Entry } from '../src/draw-rules.js';
import { lastSignupDay, signupProblem } from '../src/signup-rules.js';

const solo = (userId: number): Entry => ({ userId, nick: `p${userId}`, teamName: '', members: [] });

test('forma times do tamanho pedido e deixa a sobra na reserva', () => {
  const draw = drawTeams([1, 2, 3, 4, 5].map(solo), 2);
  assert.deepEqual(draw.teams.map((t) => [t.name, t.players.length]), [['Time 1', 2], ['Time 2', 2]]);
  assert.equal(draw.reserves.length, 1);
  const all = [...draw.teams.flatMap((t) => t.players), ...draw.reserves].map((p) => p.userId).sort();
  assert.deepEqual(all, [1, 2, 3, 4, 5]);
});

test('time completo entra inteiro e não repete o nome', () => {
  const draw = drawTeams([{ userId: 9, nick: 'cap', teamName: 'Time 1', members: ['b'] }, solo(1), solo(2)], 2);
  assert.deepEqual(draw.teams.map((t) => t.name), ['Time 1', 'Time 2']);
  assert.deepEqual(draw.teams[0]!.players.map((p) => p.nick), ['cap', 'b']);
});

test('evento com sorteio fecha no máximo na véspera', () => {
  const e = { date: '2027-03-01', team: true, teamSize: 5 };
  assert.equal(lastSignupDay(e), '2027-02-28');
  assert.equal(lastSignupDay({ ...e, signupUntil: '2027-03-01' }), '2027-02-28');
  assert.equal(lastSignupDay({ ...e, signupUntil: '2027-02-20' }), '2027-02-20');
  assert.match(signupProblem(e, new Date('2027-03-01T15:00:00Z'))!, /encerradas/);
});
