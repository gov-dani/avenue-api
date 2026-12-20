import type { FastifyBaseLogger } from 'fastify';
import { isSealed, seal } from './crypto.js';
import { query, run } from './db.js';

/** Criptografa o que foi gravado em texto puro antes da criptografia existir (tokens do TikTok e mensagens). */
export async function sealLegacySecrets(log: FastifyBaseLogger) {
  let n = 0;
  for (const t of await query<{ user_id: number; access_token: string; refresh_token: string }>('SELECT user_id, access_token, refresh_token FROM user_tiktok')) {
    if (isSealed(t.access_token) && isSealed(t.refresh_token)) continue;
    await run('UPDATE user_tiktok SET access_token = ?, refresh_token = ? WHERE user_id = ?', [
      t.access_token && !isSealed(t.access_token) ? seal(t.access_token) : t.access_token,
      t.refresh_token && !isSealed(t.refresh_token) ? seal(t.refresh_token) : t.refresh_token,
      t.user_id,
    ]);
    n++;
  }
  for (const m of await query<{ id: number; body: string }>("SELECT id, body FROM dm_messages WHERE body NOT LIKE 'enc:v1:%'")) {
    await run('UPDATE dm_messages SET body = ? WHERE id = ?', [seal(m.body), m.id]);
    n++;
  }
  if (n) log.info({ n }, 'dados sensíveis antigos foram criptografados');
}
