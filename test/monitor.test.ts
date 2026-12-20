import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, publicError } from '../src/monitor.js';

test('5xx esconde o detalhe interno e devolve o código da requisição', () => {
  const out = publicError(500, 'ER_BAD_FIELD_ERROR: coluna x', 'req-9');
  assert.equal(out.requestId, 'req-9');
  assert.ok(!out.error.includes('ER_BAD'));
});

test('429, 413 e 415 viram texto em português; outros 4xx mantêm a mensagem', () => {
  assert.match(publicError(429, 'Rate limit exceeded', 'r').error, /Muitas tentativas/);
  assert.match(publicError(413, 'x', 'r').error, /grande demais/);
  assert.match(publicError(415, 'x', 'r').error, /Formato/);
  assert.deepEqual(publicError(400, 'Nome inválido', 'r'), { error: 'Nome inválido' });
});

test('texto do navegador perde quebras de linha, é cortado e ignora tipos errados', () => {
  assert.equal(clean('a\nb\r\nc\td'), 'a b c d');
  assert.equal(clean('x'.repeat(900), 100).length, 100);
  assert.equal(clean({ a: 1 }), '');
  assert.equal(clean(undefined), '');
});
