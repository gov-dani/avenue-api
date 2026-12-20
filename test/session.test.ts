import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionRevoked } from '../src/session.js';

const at = (iso: string) => iso.slice(0, 19).replace('T', ' ');
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

test('conta que nunca revogou nada aceita qualquer login', () => {
  assert.equal(sessionRevoked(sec('2026-01-01T00:00:00Z'), null), false);
  assert.equal(sessionRevoked(undefined, null), false);
});

test('login emitido antes do corte cai; no corte ou depois vale', () => {
  const cutoff = at('2026-12-19T10:00:00Z');
  assert.equal(sessionRevoked(sec('2026-12-19T09:59:59Z'), cutoff), true);
  assert.equal(sessionRevoked(sec('2026-12-19T10:00:00Z'), cutoff), false);
  assert.equal(sessionRevoked(sec('2026-12-19T10:05:00Z'), cutoff), false);
});

test('token sem iat não vale em conta que já revogou', () => {
  assert.equal(sessionRevoked(undefined, at('2026-12-19T10:00:00Z')), true);
});
