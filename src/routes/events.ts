import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { optionalSessionId, requireManager, requireUser } from '../auth.js';
import { query, queryOne, run, transaction } from '../db.js';
import { firstIssue } from '../schemas.js';
import { signupProblem, type EventRules } from '../signup-rules.js';

const slugSchema = z.string().regex(/^[a-z0-9-]{1,60}$/);

const signupSchema = z.object({
  teamName: z.string().trim().max(40),
  gameNick: z.string().trim().min(1, 'Informe seu nick no jogo').max(40),
  contact: z.string().trim().min(3, 'Informe um contato (Discord ou WhatsApp)').max(80),
  notes: z.string().trim().max(300),
});

const statusSchema = z.object({ status: z.enum(['pending', 'approved', 'rejected']) });

interface SignupRow {
  id: number;
  event_slug: string;
  user_id: number;
  team_name: string;
  game_nick: string;
  contact: string;
  notes: string;
  status: string;
  created_at: string;
}

const mine = (r: SignupRow) => ({
  teamName: r.team_name,
  gameNick: r.game_nick,
  contact: r.contact,
  notes: r.notes,
  status: r.status,
  createdAt: r.created_at,
});

export default async function eventRoutes(app: FastifyInstance) {
  // Quantas inscrições o evento tem (público) e, se logado, a minha.
  app.get<{ Params: { slug: string } }>(
    '/events/:slug/signup',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const slug = slugSchema.safeParse(req.params.slug);
      if (!slug.success) return reply.code(404).send({ error: 'Evento não encontrado' });
      const count = await queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM event_signups WHERE event_slug = ? AND status <> 'rejected'",
        [slug.data],
      );
      const viewerId = await optionalSessionId(req);
      const row = viewerId
        ? await queryOne<SignupRow>('SELECT * FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, viewerId])
        : undefined;
      return { count: Number(count?.n ?? 0), loggedIn: Boolean(viewerId), signup: row ? mine(row) : null };
    },
  );

  app.post<{ Params: { slug: string } }>(
    '/events/:slug/signup',
    { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const slug = slugSchema.safeParse(req.params.slug);
      if (!slug.success) return reply.code(404).send({ error: 'Evento não encontrado' });
      const body = signupSchema.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: firstIssue(body.error) });
      const b = body.data;
      const userId = req.currentUser!.id;
      // Prazo e vagas são conferidos aqui, não só na tela. O FOR UPDATE no evento faz as
      // inscrições dele entrarem uma por vez, então duas pessoas não pegam a última vaga juntas.
      const refused = await transaction(async (tx) => {
        const select = async <T>(sql: string, params: unknown[]) => (await tx(sql, params)) as unknown as T[];
        const [event] = await select<{ data: string }>(
          "SELECT data FROM site_content WHERE kind = 'event' AND slug = ? FOR UPDATE",
          [slug.data],
        );
        if (!event) return { code: 404, error: 'Evento não encontrado' };
        const e = JSON.parse(event.data) as EventRules;
        const problem = signupProblem(e);
        if (problem) return { code: 403, error: problem };

        const [existing] = await select('SELECT 1 FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, userId]);
        if (existing) {
          // Editar não ocupa vaga nova e não muda a decisão da liderança
          await tx(
            'UPDATE event_signups SET team_name = ?, game_nick = ?, contact = ?, notes = ? WHERE event_slug = ? AND user_id = ?',
            [b.teamName, b.gameNick, b.contact, b.notes, slug.data, userId],
          );
          return null;
        }
        if (e.spots != null) {
          const [taken] = await select<{ n: number }>(
            "SELECT COUNT(*) AS n FROM event_signups WHERE event_slug = ? AND status <> 'rejected'",
            [slug.data],
          );
          if (Number(taken?.n ?? 0) >= e.spots) return { code: 409, error: 'Vagas esgotadas' };
        }
        await tx(
          'INSERT INTO event_signups (event_slug, user_id, team_name, game_nick, contact, notes) VALUES (?, ?, ?, ?, ?, ?)',
          [slug.data, userId, b.teamName, b.gameNick, b.contact, b.notes],
        );
        return null;
      });
      if (refused) return reply.code(refused.code).send({ error: refused.error });
      const row = (await queryOne<SignupRow>('SELECT * FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, req.currentUser!.id]))!;
      return mine(row);
    },
  );

  app.delete<{ Params: { slug: string } }>('/events/:slug/signup', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const slug = slugSchema.safeParse(req.params.slug);
    if (!slug.success) return reply.code(404).send({ error: 'Evento não encontrado' });
    await run('DELETE FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, req.currentUser!.id]);
    return reply.code(204).send();
  });

  // Gestão: todas as inscrições, do evento escolhido ou de todos.
  app.get<{ Querystring: { slug?: string } }>('/owner/signups', { preHandler: requireManager }, async (req) => {
    const slug = req.query.slug ? slugSchema.safeParse(req.query.slug) : null;
    const rows = await query<SignupRow & { username: string; display_name: string; avatar_url: string }>(
      `SELECT s.*, u.username, p.display_name, p.avatar_url
       FROM event_signups s JOIN users u ON u.id = s.user_id JOIN user_profiles p ON p.user_id = s.user_id
       ${slug?.success ? 'WHERE s.event_slug = ?' : ''} ORDER BY s.event_slug, s.id`,
      slug?.success ? [slug.data] : [],
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        eventSlug: r.event_slug,
        username: r.username,
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        ...mine(r),
      })),
    };
  });

  app.patch<{ Params: { id: string } }>('/owner/signups/:id', { preHandler: requireManager }, async (req, reply) => {
    const id = Number(req.params.id);
    const body = statusSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !body.success) return reply.code(400).send({ error: 'Pedido inválido' });
    const res = await run('UPDATE event_signups SET status = ? WHERE id = ?', [body.data.status, id]);
    if (res.affectedRows === 0 && !(await queryOne('SELECT 1 FROM event_signups WHERE id = ?', [id]))) {
      return reply.code(404).send({ error: 'Inscrição não encontrada' });
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/owner/signups/:id', { preHandler: requireManager }, async (req, reply) => {
    await run('DELETE FROM event_signups WHERE id = ?', [Number(req.params.id)]);
    return reply.code(204).send();
  });
}
