import { query, queryOne, run } from './db.js';
import { eloFor } from './elo.js';
import { notifyUser } from './inbox.js';
import { awardCoins } from './shop.js';
import { WHITELISTED_SQL } from './users.js';

/** Quanto vale cada coisa. Ganhos de missão e de conquista trazem o valor junto; aqui ficam os fixos. */
export const XP = {
  checkin: 10,
  conquista: 50,
  voto: 5,
  conviteConvidante: 100,
  conviteConvidado: 50,
  criadorSemana: 300,
  criadorMes: 500,
} as const;

export async function totalXp(userId: number): Promise<number> {
  const row = await queryOne<{ s: number | null }>('SELECT SUM(amount) AS s FROM xp_log WHERE user_id = ?', [userId]);
  return Number(row?.s ?? 0);
}

/**
 * Dá XP uma única vez por (kind, ref). Devolve false se a pessoa já tinha ganhado este.
 * Se o ganho muda o elo, avisa no sino do site.
 */
export async function awardXp(userId: number, kind: string, ref: string, amount: number): Promise<boolean> {
  const before = await totalXp(userId);
  const res = await run('INSERT IGNORE INTO xp_log (user_id, kind, ref, amount) VALUES (?, ?, ?, ?)', [userId, kind, ref.slice(0, 60), amount]);
  if (res.affectedRows === 0) return false;
  // Cada XP ganho rende o mesmo tanto em AV9coins (o histórico antigo não conta)
  if (kind !== 'legado') await awardCoins(userId, 'xp', `${kind}:${ref}`, amount).catch(() => {});

  const was = eloFor(before);
  const now = eloFor(before + amount);
  if (now.index > was.index) {
    await notifyUser(userId, 'xp', `Você subiu para ${now.name}!`, '/progresso').catch(() => {});
  }
  return true;
}

export interface XpRow {
  userId: number;
  xp: number;
}

/** Quem mais tem XP, só entre quem tem perfil público. */
export async function topByXp(limit: number): Promise<XpRow[]> {
  const rows = await query<{ user_id: number; xp: number }>(
    `SELECT x.user_id, SUM(x.amount) AS xp FROM xp_log x JOIN users u ON u.id = x.user_id
     WHERE ${WHITELISTED_SQL} GROUP BY x.user_id HAVING xp > 0 ORDER BY xp DESC, x.user_id LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({ userId: r.user_id, xp: Number(r.xp) }));
}

/** Posição de quem tem este XP no ranking (1 = primeiro). */
export async function positionFor(xp: number): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (
       SELECT x.user_id, SUM(x.amount) AS s FROM xp_log x JOIN users u ON u.id = x.user_id
       WHERE ${WHITELISTED_SQL} GROUP BY x.user_id HAVING s > ?
     ) t`,
    [xp],
  );
  return Number(row?.n ?? 0) + 1;
}

/** XP ganho entre duas datas (formato do banco), sem contar o que veio do histórico nem o prêmio do hall. */
export const gainedBetween = (from: string, to: string, limit: number) =>
  query<{ user_id: number; s: number }>(
    `SELECT x.user_id, SUM(x.amount) AS s FROM xp_log x JOIN users u ON u.id = x.user_id
     WHERE x.kind NOT IN ('legado', 'hall') AND x.created_at >= ? AND x.created_at < ? AND ${WHITELISTED_SQL}
     GROUP BY x.user_id HAVING s > 0 ORDER BY s DESC, x.user_id LIMIT ?`,
    [from, to, limit],
  );

const KIND_LABEL: Record<string, string> = {
  checkin: 'Entrou hoje',
  sequencia: 'Bônus de sequência',
  missao: 'Missão cumprida',
  semana: 'Semana perfeita',
  missaodia: 'Missão do dia',
  bau: 'Baú do dia',
  cadeia: 'Missão de boas-vindas',
  temporada: 'Missão de temporada',
  epica: 'Missão épica do mês',
  coop: 'Meta da comunidade',
  discord: 'Atividade no Discord',
  conquista: 'Conquista',
  voto: 'Voto na comunidade',
  convite: 'Convite aprovado',
  boasvindas: 'Boas-vindas por convite',
  hall: 'Hall da fama',
  legado: 'Histórico na Avenue',
};

export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? 'XP';

export const recentXp = (userId: number, limit = 8) =>
  query<{ kind: string; ref: string; amount: number; created_at: string }>(
    'SELECT kind, ref, amount, created_at FROM xp_log WHERE user_id = ? AND amount > 0 ORDER BY id DESC LIMIT ?',
    [userId, limit],
  );
