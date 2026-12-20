import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

type Exec = (sql: string, params?: unknown[]) => Promise<unknown>;
type Fetch = <T>(sql: string, params?: unknown[]) => Promise<T[]>;

export const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

/** Quebra um arquivo .sql em comandos, ignorando linhas de comentário. */
export function splitStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const checksum = (sql: string) => createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');

/**
 * Aplica as migrations que ainda não rodaram, em ordem de nome.
 * Devolve os nomes aplicados. Falha se um arquivo já aplicado foi alterado depois.
 */
export async function runMigrations(dir: string, exec: Exec, fetch: Fetch): Promise<string[]> {
  await exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name       VARCHAR(100) NOT NULL PRIMARY KEY,
       checksum   CHAR(64)     NOT NULL,
       applied_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => MIGRATION_NAME.test(f)).sort();
  const done = new Map((await fetch<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations')).map((r) => [r.name, r.checksum]));
  const applied: string[] = [];
  for (const file of files) {
    const sql = await readFile(join(dir, file), 'utf8');
    const sum = checksum(sql);
    const prev = done.get(file);
    if (prev) {
      if (prev !== sum) throw new Error(`A migration ${file} já foi aplicada e depois foi alterada. Crie uma nova em vez de editar.`);
      continue;
    }
    for (const stmt of splitStatements(sql)) await exec(stmt);
    await exec('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)', [file, sum]);
    applied.push(file);
  }
  return applied;
}
