import type { FastifyBaseLogger } from 'fastify';
import { query, run, withLock } from './db.js';
import { notifyUser } from './inbox.js';
import { ACHIEVEMENT_BY_KEY, earnedKeys } from './achievement-rules.js';
import { ensureMonthlyHall, ensureWeeklyPoll, finalizePolls } from './polls.js';
import { sweepDaily } from './daily.js';
import { rewardInvites, settleMissions } from './progress.js';
import { payActivity } from './discord-activity.js';
import { sweepQuests } from './quests.js';
import { XP, awardXp } from './xp.js';

interface StatRow {
  id: number;
  views: number;
  age_days: number;
  posts: number;
  followers: number;
  likes: number;
  photos: number;
  events: number;
  invites: number;
}

/** Maior sequência de dias seguidos de cada pessoa, numa consulta só (ilhas de datas consecutivas). */
async function bestStreaks(): Promise<Map<number, number>> {
  const rows = await query<{ user_id: number; best: number }>(
    `SELECT user_id, MAX(n) AS best FROM (
       SELECT user_id, COUNT(*) AS n FROM (
         SELECT user_id, day, DATE_SUB(day, INTERVAL ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY day) DAY) AS grp FROM user_checkins
       ) g GROUP BY user_id, grp
     ) s GROUP BY user_id`,
  );
  return new Map(rows.map((r) => [r.user_id, Number(r.best)]));
}

/**
 * XP de quem já estava na Avenue antes do sistema de XP: uma vez só, a partir do que a pessoa já tinha feito.
 * Tem teto para não passar quem começou agora a jogar o jogo.
 */
export const legacyXp = (s: { views: number; posts: number; likes: number; followers: number }) =>
  Math.min(1000, Math.floor(s.views / 10) + s.posts * 2 + s.likes + s.followers * 3);

/** Calcula as conquistas de todo mundo numa consulta só e grava (e avisa) quem ganhou algo novo. */
export async function sweepAchievements(): Promise<number> {
  const [rows, have, streaks, legacyDone] = await Promise.all([
    query<StatRow>(
      `SELECT u.id, u.views, DATEDIFF(UTC_TIMESTAMP(), u.created_at) AS age_days,
         (SELECT COUNT(*) FROM posts t WHERE t.user_id = u.id AND t.parent_id IS NULL) AS posts,
         (SELECT COUNT(*) FROM user_follows f WHERE f.followed_id = u.id) AS followers,
         (SELECT COUNT(*) FROM post_likes l JOIN posts t ON t.id = l.post_id WHERE t.user_id = u.id AND l.user_id <> u.id) AS likes,
         (SELECT COUNT(*) FROM user_photos ph WHERE ph.user_id = u.id AND ph.hidden = 0) AS photos,
         (SELECT COUNT(*) FROM event_signups e WHERE e.user_id = u.id AND e.status <> 'rejected') AS events,
         (SELECT COUNT(*) FROM invites i WHERE i.inviter_id = u.id AND i.rewarded_at IS NOT NULL) AS invites
       FROM users u WHERE u.whitelisted = 1 OR u.role <> 'visitante'`,
    ),
    query<{ user_id: number; achievement: string }>('SELECT user_id, achievement FROM user_achievements'),
    bestStreaks(),
    query<{ user_id: number }>("SELECT user_id FROM xp_log WHERE kind = 'legado'"),
  ]);
  const owned = new Set(have.map((h) => `${h.user_id}:${h.achievement}`));
  const settled = new Set(legacyDone.map((r) => r.user_id));
  let granted = 0;
  for (const r of rows) {
    // Histórico: um registro por pessoa, mesmo de 0 XP, para não recalcular
    if (!settled.has(r.id)) {
      await run("INSERT IGNORE INTO xp_log (user_id, kind, ref, amount) VALUES (?, 'legado', 'inicio', ?)", [
        r.id,
        legacyXp({ views: Number(r.views), posts: Number(r.posts), likes: Number(r.likes), followers: Number(r.followers) }),
      ]);
    }

    const keys = earnedKeys({
      views: Number(r.views),
      ageDays: Number(r.age_days),
      posts: Number(r.posts),
      followers: Number(r.followers),
      likesReceived: Number(r.likes),
      photos: Number(r.photos),
      events: Number(r.events),
      streak: streaks.get(r.id) ?? 0,
      invites: Number(r.invites),
    });
    for (const key of keys) {
      if (owned.has(`${r.id}:${key}`)) continue;
      const res = await run('INSERT IGNORE INTO user_achievements (user_id, achievement) VALUES (?, ?)', [r.id, key]);
      if (res.affectedRows === 0) continue;
      granted++;
      await awardXp(r.id, 'conquista', key, XP.conquista);
      await notifyUser(r.id, 'achievement', `Nova conquista: ${ACHIEVEMENT_BY_KEY.get(key)!.label}`, '/painel');
    }
  }

  // Conquistas que já existiam antes do XP também valem (sem aviso, para ninguém receber dezenas de uma vez)
  await run(
    "INSERT IGNORE INTO xp_log (user_id, kind, ref, amount) SELECT user_id, 'conquista', achievement, ? FROM user_achievements",
    [XP.conquista],
  );
  return granted;
}

/** Tudo que depende do relógio ou de dados espalhados: roda a cada poucos minutos. */
export async function sweepProgress(log: FastifyBaseLogger) {
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      log.warn({ err }, `varredura de ${name} falhou`);
    }
  };
  await step('convites', rewardInvites);
  await step('conquistas', sweepAchievements);
  await step('missões', () => settleMissions());
  await step('missões do dia', () => sweepDaily());
  await step('missões especiais', () => sweepQuests());
  await step('atividade no Discord', payActivity);
  await step('votações', async () => {
    await finalizePolls();
    await ensureWeeklyPoll();
    await ensureMonthlyHall();
  });
}

export function startAchievements(log: FastifyBaseLogger) {
  const tick = () => withLock('sweep-progress', () => sweepProgress(log)).catch((err) => log.error(err, 'varredura falhou'));
  void tick();
  setInterval(tick, 10 * 60 * 1000).unref();
}
