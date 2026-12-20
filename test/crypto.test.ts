import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSealed, open, seal } from '../src/crypto.js';

test('selar e abrir devolve o texto original, inclusive acentos e emoji', () => {
  const text = 'olá, tudo bem? 🔥 ' + 'x'.repeat(900);
  const s = seal(text);
  assert.ok(isSealed(s));
  assert.ok(!s.includes('olá'));
  assert.equal(open(s), text);
});

test('o mesmo texto selado duas vezes dá resultados diferentes', () => {
  assert.notEqual(seal('igual'), seal('igual'));
});

test('texto antigo sem prefixo passa direto', () => {
  assert.equal(open('token-antigo'), 'token-antigo');
  assert.equal(isSealed('token-antigo'), false);
});

test('texto adulterado ou cortado é recusado', () => {
  const s = seal('segredo');
  const bad = s.slice(0, -2) + (s.endsWith('A') ? 'B' : 'A') + s.slice(-1);
  assert.throws(() => open(bad));
  assert.throws(() => open('enc:v1:so-um-pedaco'));
});
