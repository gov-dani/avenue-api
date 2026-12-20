import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { optionalSessionId, requireManager, requireUser } from '../auth.js';
import { queryOne, run, transaction } from '../db.js';
import { MAX_OPTIONS, castVote, listHall, listPolls } from '../polls.js';
import { fromSql, sqlTime } from '../period.js';
import { firstIssue } from '../schemas.js';
import { isWhitelisted } from '../users.js';

const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

const pollSchema = z.object({
  title: z.string().trim().min(3, 'Dê um título à votação').max(120),
  description: z.string().trim().max(300).default(''),
  /** Quando a votação encerra (ISO) */
  closesAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Data de encerramento inválida'),
  options: z
    .array(
      z.object({
        label: z.string().trim().min(1, 'Toda opção precisa de um nome').max(80),
        /** @usuário de quem recebe o voto (opcional) */
        username: z.string().trim().max(32).optional(),
        /** Evento do site que a opção representa (opcional) */
        eventSlug: z.string().trim().max(60).optional(),
      }),
    )
    .min(2, 'Coloque ao menos duas opções')
    .max(MAX_OPTIONS, `No máximo ${MAX_OPTIONS} opções`),
});

const hallSchema = z.object({
  title: z.string().trim().min(2, 'Dê um título').max(100),
  detail: z.string().trim().max(300).default(''),
  /** Nome do vencedor quando não é uma conta (um time, por exemplo) */
  winnerName: z.string().trim().max(60).default(''),
  username: z.string().trim().max(32).optional(),
  /** Data do feito (ISO); sem ela vale agora */
  at: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Data inválida').optional(),
});

const idOf = (v: string) => (/^\d{1,10}$/.test(v) ? Number(v) : null);

export default async function communityRoutes(app: FastifyInstance) {
  const audit = (actor: string, action: string, target = '', detail = '') =>
    run('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)', [actor, action, target.slice(0, 64), detail.slice(0, 300)]);

  // ---------- Votações ----------
  app.get('/polls', limit(60), async (req) => {
    const viewerId = await optionalSessionId(req);
    return { loggedIn: Boolean(viewerId), ...(await listPolls(viewerId)) };
  });

  app.post<{ Params: { id: string } }>('/polls/:id/vote', { preHandler: requireUser, ...limit(20) }, async (req, reply) => {
    const me = req.currentUser!;
    if (!isWhitelisted(me)) return reply.code(403).send({ error: 'Só quem tem perfil liberado pode votar' });
    const pollId = idOf(req.params.id);
    const body = z.object({ optionId: z.number().int().positive() }).safeParse(req.body);
    if (!pollId || !body.success) return reply.code(400).send({ error: 'Voto inválido' });

    const problem = await castVote(me.id, pollId, body.data.optionId);
    if (problem === 'not_found') return reply.code(404).send({ error: 'Votação não encontrada' });
    if (problem === 'closed') return reply.code(409).send({ error: 'Esta votação não está aberta' });
    if (problem === 'bad_option') return reply.code(400).send({ error: 'Essa opção não existe nesta votação' });
    if (problem === 'self') return reply.code(409).send({ error: 'Você não pode votar em você mesmo' });

    const { open, closed } = await listPolls(me.id);
    return [...open, ...closed].find((p) => p.id === pollId) ?? null;
  });

  // ---------- Hall da Fama ----------
  app.get('/hall', limit(60), async () => listHall());

  // ---------- Gestão ----------
  app.get('/owner/polls', { preHandler: requireManager }, async () => listPolls(null));

  app.post('/owner/polls', { preHandler: requireManager }, async (req, reply) => {
    const parsed = pollSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const { title, description, closesAt, options } = parsed.data;

    const closes = Date.parse(closesAt);
    if (closes <= Date.now() + 60_000) return reply.code(400).send({ error: 'O encerramento precisa estar no futuro' });
    if (closes > Date.now() + 60 * 86_400_000) return reply.code(400).send({ error: 'A votação pode durar no máximo 60 dias' });

    const resolved: [string, number | null, string | null][] = [];
    for (const o of options) {
      let userId: number | null = null;
      if (o.username) {
        const u = await queryOne<{ id: number }>('SELECT id FROM users WHERE username = ?', [o.username.replace(/^@/, '')]);
        if (!u) return reply.code(400).send({ error: `Não existe o @${o.username.replace(/^@/, '')}` });
        userId = u.id;
      }
      if (o.eventSlug && !(await queryOne("SELECT 1 FROM site_content WHERE kind = 'event' AND slug = ?", [o.eventSlug]))) {
        return reply.code(400).send({ error: `Não existe o evento "${o.eventSlug}"` });
      }
      resolved.push([o.label, userId, o.eventSlug || null]);
    }

    const actor = req.currentUser!;
    const id = await transaction(async (tx) => {
      const { insertId } = await tx(
        'INSERT INTO polls (kind, period, title, description, opens_at, closes_at, created_by) VALUES (?, NULL, ?, ?, UTC_TIMESTAMP(), ?, ?)',
        ['custom', title, description, sqlTime(closes), actor.username],
      );
      await tx('INSERT INTO poll_options (poll_id, sort_order, label, user_id, event_slug) VALUES ?', [
        resolved.map(([label, userId, slug], i) => [insertId, i, label, userId, slug]),
      ]);
      return insertId;
    });
    await audit(actor.username, 'votação criada', title);
    return reply.code(201).send({ id });
  });

  // Encerra agora
  app.post<{ Params: { id: string } }>('/owner/polls/:id/close', { preHandler: requireManager }, async (req, reply) => {
    const id = idOf(req.params.id);
    if (!id) return reply.code(404).send({ error: 'Votação não encontrada' });
    const poll = await queryOne<{ title: string; closes_at: string }>('SELECT title, closes_at FROM polls WHERE id = ?', [id]);
    if (!poll) return reply.code(404).send({ error: 'Votação não encontrada' });
    if (fromSql(poll.closes_at) <= Date.now()) return reply.code(409).send({ error: 'Esta votação já terminou' });
    await run('UPDATE polls SET closes_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
    await audit(req.currentUser!.username, 'votação encerrada', poll.title);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/owner/polls/:id', { preHandler: requireManager }, async (req, reply) => {
    const id = idOf(req.params.id);
    const poll = id ? await queryOne<{ title: string }>('SELECT title FROM polls WHERE id = ?', [id]) : undefined;
    if (!id || !poll) return reply.code(404).send({ error: 'Votação não encontrada' });
    await run('DELETE FROM polls WHERE id = ?', [id]);
    await audit(req.currentUser!.username, 'votação apagada', poll.title);
    return reply.code(204).send();
  });

  app.post('/owner/hall', { preHandler: requireManager }, async (req, reply) => {
    const parsed = hallSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const { title, detail, winnerName, username, at } = parsed.data;

    let userId: number | null = null;
    let name = winnerName;
    if (username) {
      const u = await queryOne<{ id: number; display_name: string }>(
        'SELECT u.id, p.display_name FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.username = ?',
        [username.replace(/^@/, '')],
      );
      if (!u) return reply.code(400).send({ error: `Não existe o @${username.replace(/^@/, '')}` });
      userId = u.id;
      name ||= u.display_name;
    }
    if (!userId && !name) return reply.code(400).send({ error: 'Informe o @ de quem ganhou ou o nome do vencedor' });

    const { insertId } = await run(
      'INSERT INTO hall_of_fame (kind, period, user_id, winner_name, title, detail, happened_at, created_by) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)',
      ['event', userId, name, title, detail, sqlTime(at ? Date.parse(at) : Date.now()), req.currentUser!.username],
    );
    await audit(req.currentUser!.username, 'hall da fama', name || username || '', title);
    return reply.code(201).send({ id: insertId });
  });

  app.delete<{ Params: { id: string } }>('/owner/hall/:id', { preHandler: requireManager }, async (req, reply) => {
    const id = idOf(req.params.id);
    const row = id ? await queryOne<{ title: string; winner_name: string }>('SELECT title, winner_name FROM hall_of_fame WHERE id = ?', [id]) : undefined;
    if (!id || !row) return reply.code(404).send({ error: 'Entrada não encontrada' });
    await run('DELETE FROM hall_of_fame WHERE id = ?', [id]);
    await audit(req.currentUser!.username, 'hall da fama removido', row.winner_name, row.title);
    return reply.code(204).send();
  });
}
