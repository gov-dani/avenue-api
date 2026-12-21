import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';

// Trava das AV9coins infinitas: só uma conta, e nada no código troca o Discord ID de uma conta.
// Se um destes testes quebrar, alguém abriu um caminho para outra conta ganhar o saldo infinito.
const src = new URL('../src/', import.meta.url);
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
const read = (f: string) => readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8');

describe('AV9coins infinitas', () => {
  it('a lista tem só o Discord ID do dono, escrito no código', () => {
    const lists = [...read('shop.ts').matchAll(/UNLIMITED_DISCORD_IDS = new Set\(\[([^\]]*)\]\)/g)].map((m) => m[1]);
    assert.deepEqual(lists, ["'504882460106948619'"]);
    for (const f of files) assert.doesNotMatch(read(f), /UNLIMITED_DISCORD_IDS\s*\.\s*add/, f);
  });

  it('nenhum UPDATE mexe no discord_id de uma conta', () => {
    for (const f of files) assert.doesNotMatch(read(f), /UPDATE\s+users\b[^'"`]*?SET[^'"`]*?\bdiscord_id\s*=[^'"`]*?WHERE\s+id\b/i, f);
  });
});
