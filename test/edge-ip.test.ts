import assert from 'node:assert/strict';
import { test } from 'node:test';
import { edgeClientIp, isLoopback } from '../src/edge-ip.ts';

test('só aceita o IP informado quando a conexão vem da própria máquina (Caddy)', () => {
  assert.equal(edgeClientIp('203.0.113.7', '127.0.0.1'), '203.0.113.7');
  assert.equal(edgeClientIp('203.0.113.7', '::1'), '203.0.113.7');
  assert.equal(edgeClientIp('203.0.113.7', '::ffff:127.0.0.1'), '203.0.113.7');
  assert.equal(edgeClientIp('2001:db8::1', '127.0.0.1'), '2001:db8::1');
});

test('ignora o cabeçalho quando a conexão vem de fora', () => {
  for (const remote of ['8.8.8.8', '10.0.0.5', '192.168.1.2', '::ffff:8.8.8.8', undefined, '']) {
    assert.equal(edgeClientIp('203.0.113.7', remote), undefined, String(remote));
  }
});

test('recusa valor que não é um IP (nada de lista, texto ou injeção)', () => {
  for (const bad of ['', 'abc', '1.2.3.4, 5.6.7.8', '1.2.3.4\r\nX-Evil: 1', '999.1.1.1', '1.2.3.4:80', '<script>', undefined, ['1.2.3.4']]) {
    assert.equal(edgeClientIp(bad as string, '127.0.0.1'), undefined, JSON.stringify(bad));
  }
});

test('isLoopback não confunde endereços parecidos', () => {
  assert.ok(isLoopback('127.0.0.1'));
  assert.ok(!isLoopback('128.0.0.1'));
  assert.ok(!isLoopback('1127.0.0.1'));
  assert.ok(!isLoopback('::2'));
});
