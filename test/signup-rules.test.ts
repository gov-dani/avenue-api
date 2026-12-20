import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signupProblem } from '../src/signup-rules.js';

const at = (iso: string) => new Date(iso);
const e = { date: '2027-01-10', signupUntil: '2027-01-09' };

test('aceita até o fim do último dia, no horário de Brasília', () => {
  assert.equal(signupProblem(e, at('2027-01-10T02:59:00Z')), null);
  assert.match(signupProblem(e, at('2027-01-10T03:01:00Z'))!, /encerradas/);
});

test('sem prazo, aceita até o dia do evento', () => {
  assert.equal(signupProblem({ date: '2027-01-10' }, at('2027-01-10T20:00:00Z')), null);
  assert.match(signupProblem({ date: '2027-01-10' }, at('2027-01-11T12:00:00Z'))!, /já aconteceu/);
});

test('evento com link externo não recebe inscrição pelo site', () => {
  assert.match(signupProblem({ date: '2027-01-10', signupUrl: 'https://x.test' }, at('2027-01-01T12:00:00Z'))!, /externo/);
});
