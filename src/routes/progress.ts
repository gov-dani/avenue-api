import type { FastifyInstance } from 'fastify';
import { requireUser } from '../auth.js';
import { dailyView, openChest } from '../daily.js';
import { eloFor, withSpecialElo } from '../elo.js';
import { activityView } from '../discord-activity.js';
import { questsView } from '../quests.js';
import { CODE_PATTERN, checkin, inviteSummary, inviterByCode, missionsView, progressOf } from '../progress.js';
import { listUsers, toCard } from '../users.js';
import { topByXp } from '../xp.js';

const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

export default async function progressRoutes(app: FastifyInstance) {
  // Ranking por XP, com o elo de cada um
  app.get('/ranking/xp', async () => {
    const top = await topByXp(50);
    if (top.length === 0) return [];
    const users = await listUsers(`u.id IN (${top.map((t) => Number(t.userId)).join(',')})`);
    const by = new Map(users.map((u) => [u.id, u]));
    return top.flatMap((t) => {
      const u = by.get(t.userId);
      return u ? [{ ...toCard(u), xp: t.xp, elo: withSpecialElo(eloFor(t.xp), u.discord_id) }] : [];
    });
  });

  // Marca a presença de hoje (uma por dia) e devolve o progresso
  app.post('/me/checkin', { preHandler: requireUser, ...limit(30) }, async (req) => {
    const me = req.currentUser!;
    const result = await checkin(me.id);
    return { first: result.first, gained: result.gained, ...(await progressOf(me.id)) };
  });

  app.get('/me/progress', { preHandler: requireUser, ...limit(60) }, async (req) => progressOf(req.currentUser!.id));

  app.get('/me/missions', { preHandler: requireUser, ...limit(60) }, async (req) => missionsView(req.currentUser!.id));

  // Missões do dia e o baú que elas destravam
  app.get('/me/daily', { preHandler: requireUser, ...limit(60) }, async (req) => dailyView(req.currentUser!.id));

  app.post('/me/daily/chest', { preHandler: requireUser, ...limit(20) }, async (req, reply) => {
    const res = await openChest(req.currentUser!.id);
    if (!res.ok) return reply.code(409).send({ error: res.error });
    return res;
  });

  // Cadeia de boas-vindas, temporada, épicas do mês e meta da comunidade
  app.get('/me/quests', { preHandler: requireUser, ...limit(60) }, async (req) => questsView(req.currentUser!.id));

  // Minutos em call e mensagens no Discord, e quanto isso já rendeu
  app.get('/me/discord-activity', { preHandler: requireUser, ...limit(60) }, async (req) => activityView(req.currentUser!.id));

  app.get('/me/invites', { preHandler: requireUser, ...limit(30) }, async (req) => inviteSummary(req.currentUser!.id));

  // Quem está convidando, para a página do convite (pública)
  app.get<{ Params: { code: string } }>('/invites/:code', limit(60), async (req, reply) => {
    const code = req.params.code.toUpperCase();
    if (!CODE_PATTERN.test(code)) return reply.code(404).send({ error: 'Convite não encontrado' });
    const inviter = await inviterByCode(code);
    if (!inviter) return reply.code(404).send({ error: 'Convite não encontrado' });
    return { code, inviter: { username: inviter.username, displayName: inviter.display_name, avatarUrl: inviter.avatar_url } };
  });
}
