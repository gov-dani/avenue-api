import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, dayKey, monthOf, prevDay, streakOf, weekFromKey, weekOf } from '../src/period.js';

const at = (iso: string) => Date.parse(iso);

test('o dia vira à meia-noite de Brasília, não de Greenwich', () => {
  assert.equal(dayKey(at('2026-12-19T02:59:00Z')), '2026-12-18');
  assert.equal(dayKey(at('2026-12-19T03:00:00Z')), '2026-12-19');
});

test('somar e subtrair dias atravessa mês e ano', () => {
  assert.equal(prevDay('2027-01-01'), '2026-12-31');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('a semana vai de segunda a domingo, em Brasília', () => {
  // 19/12/2026 é sábado
  const w = weekOf(at('2026-12-19T15:00:00Z'));
  assert.equal(w.key, '2026-12-14');
  assert.equal(w.start, '2026-12-14 03:00:00');
  assert.equal(w.end, '2026-12-21 03:00:00');
});

test('segunda de madrugada em Brasília ainda é a semana anterior até 03h UTC', () => {
  assert.equal(weekOf(at('2026-12-14T02:59:00Z')).key, '2026-12-07');
  assert.equal(weekOf(at('2026-12-14T03:00:00Z')).key, '2026-12-14');
});

test('weekFromKey devolve a mesma semana', () => {
  const w = weekOf(at('2026-12-19T15:00:00Z'));
  assert.deepEqual(weekFromKey(w.key), w);
});

test('semanas seguidas têm índices seguidos', () => {
  const a = weekOf(at('2026-12-19T15:00:00Z'));
  const b = weekOf(at('2026-12-26T15:00:00Z'));
  assert.equal(b.index, a.index + 1);
});

test('o mês anterior é o que acabou de fechar', () => {
  const m = monthOf(at('2027-01-05T12:00:00Z'), 1);
  assert.equal(m.key, '2026-12');
  assert.equal(m.start, '2026-12-01 03:00:00');
  assert.equal(m.end, '2027-01-01 03:00:00');
});

test('sequência: dias seguidos até hoje', () => {
  const s = streakOf(['2026-12-17', '2026-12-18', '2026-12-19'], '2026-12-19');
  assert.equal(s.current, 3);
  assert.equal(s.since, '2026-12-17');
  assert.equal(s.checkedToday, true);
});

test('sequência: ainda vale se a pessoa só não entrou hoje', () => {
  const s = streakOf(['2026-12-17', '2026-12-18'], '2026-12-19');
  assert.equal(s.current, 2);
  assert.equal(s.checkedToday, false);
});

test('sequência: um dia de falta zera a atual mas guarda a melhor', () => {
  const s = streakOf(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-18'], '2026-12-19');
  assert.equal(s.current, 1);
  assert.equal(s.best, 4);
});

test('sequência: sem nenhum dia', () => {
  assert.deepEqual(streakOf([], '2026-12-19'), { current: 0, best: 0, since: '', checkedToday: false });
});
