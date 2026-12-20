import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MIGRATION_NAME, checksum, runMigrations, splitStatements } from '../src/migrate.ts';

test('splitStatements ignora comentários e separa por ponto e vírgula', () => {
  assert.deepEqual(splitStatements('-- oi\nCREATE TABLE a (id INT);\n\n-- x\nALTER TABLE a ADD b INT;\n'), ['CREATE TABLE a (id INT)', 'ALTER TABLE a ADD b INT']);
});

test('só nomes NNNN_descricao.sql contam como migration', () => {
  assert.ok(MIGRATION_NAME.test('0001_posts_index.sql'));
  for (const bad of ['README.md', '1_x.sql', '0001-x.sql', '0001_X.sql', '0001_x.sql.bak']) assert.ok(!MIGRATION_NAME.test(bad), bad);
});

/** Banco falso na memória: guarda o que foi executado e o que está em schema_migrations. */
function fakeDb() {
  const executed: string[] = [];
  const table = new Map<string, string>();
  return {
    executed,
    table,
    exec: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('INSERT INTO schema_migrations')) table.set(params[0] as string, params[1] as string);
      else executed.push(sql);
    },
    fetch: async <T>() => [...table].map(([name, checksum]) => ({ name, checksum })) as unknown as T[],
  };
}

test('aplica em ordem, uma vez, e não repete na segunda subida', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  await writeFile(join(dir, '0002_b.sql'), 'ALTER TABLE t ADD b INT;');
  await writeFile(join(dir, '0001_a.sql'), '-- criar\nCREATE TABLE t (id INT);');
  await writeFile(join(dir, 'README.md'), 'ignorado');
  const db = fakeDb();
  assert.deepEqual(await runMigrations(dir, db.exec, db.fetch), ['0001_a.sql', '0002_b.sql']);
  assert.deepEqual(db.executed.filter((s) => !s.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')), ['CREATE TABLE t (id INT)', 'ALTER TABLE t ADD b INT']);
  assert.deepEqual(await runMigrations(dir, db.exec, db.fetch), []);
});

test('migration já aplicada que foi editada derruba a subida', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  await writeFile(join(dir, '0001_a.sql'), 'CREATE TABLE t (id INT);');
  const db = fakeDb();
  db.table.set('0001_a.sql', checksum('CREATE TABLE t (outra INT);'));
  await assert.rejects(runMigrations(dir, db.exec, db.fetch), /já foi aplicada e depois foi alterada/);
});
