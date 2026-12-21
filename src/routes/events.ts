import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { optionalSessionId, requireManager, requireUser } from '../auth.js';
import { query, queryOne, run, transaction } from '../db.js';
import { getDraw, runDraw, splitMembers } from '../draw.js';
import { firstIssue } from '../schemas.js';
import { hasDraw, signupProblem, type EventRules } from '../signup-rules.js';

const slugSchema = z.string().regex(/^[a-z0-9-]{1,60}$/);

const signupSchema = z.object({
  teamName: z.string().trim().max(40),
  gameNick: z.string().trim().min(1, 'Informe seu nick no jogo').max(40),
  contact: z.string().trim().min(3, 'Informe um contato (Discord ou WhatsApp)').max(80),
  notes: z.string().trim().max(300),
  // Companheiros de um time completo (sem contar quem está inscrevendo)
  members: z.array(z.string().trim().min(1).max(24)).max(19).default([]),
});

const renameSchema = z.object({ index: z.number().int().min(0), name: z.string().trim().min(1, 'Informe o nome').max(40) });

/** Quantas pessoas as inscrições ocupam: quem inscreve + os companheiros do time completo. */
const PEOPLE_SQL = "COALESCE(SUM(IF(members = '', 1, 2 + CHAR_LENGTH(members) - CHAR_LENGTH(REPLACE(members, '\\n', '')))), 0)";

const statusSchema = z.object({ status: z.enum(['pending', 'approved', 'rejected']) });

interface SignupRow {
  id: number;
  event_slug: string;
  user_id: number;
  team_name: string;
  game_nick: string;
  contact: string;
  notes: string;
  members: string;
  status: string;
  created_at: string;
}

const mine = (r: SignupRow) => ({
  teamName: r.team_name,
  gameNick: r.game_nick,
  contact: r.contact,
  notes: r.notes,
  members: splitMembers(r.members),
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
        `SELECT ${PEOPLE_SQL} AS n FROM event_signups WHERE event_slug = ? AND status <> 'rejected'`,
        [slug.data],
      );
      // Se as inscrições já fecharam e o sorteio ainda não rodou, roda agora
      const drawn = (await getDraw(slug.data)) ?? (await runDraw(slug.data).then((d) => ('error' in d ? null : d)));
      const viewerId = await optionalSessionId(req);
      const row = viewerId
        ? await queryOne<SignupRow>('SELECT * FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, viewerId])
        : undefined;
      // Público: só nomes de time e nicks, nunca contato
      const draw = drawn && {
        teams: drawn.teams.map((t) => ({ name: t.name, players: t.players.map((p) => p.nick), mine: t.players.some((p) => p.userId === viewerId && viewerId != null) })),
        reserves: drawn.reserves.map((p) => p.nick),
      };
      return { count: Number(count?.n ?? 0), loggedIn: Boolean(viewerId), signup: row ? mine(row) : null, draw };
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
        const [drawn] = await select('SELECT 1 FROM event_draws WHERE event_slug = ?', [slug.data]);
        if (drawn) return { code: 403, error: 'Os times desse evento já foram sorteados' };

        // Com sorteio, nome de time só existe em time completo; sem sorteio, fica como sempre foi
        let teamName = b.teamName;
        let members = '';
        if (hasDraw(e)) {
          if (e.fullTeams && b.members.length > 0) {
            if (b.members.length !== e.teamSize! - 1) return { code: 400, error: `Time completo tem ${e.teamSize} pessoas: informe os ${e.teamSize! - 1} companheiros` };
            if (!teamName) return { code: 400, error: 'Informe o nome do time' };
            members = b.members.map((m) => m.replace(/\s+/g, ' ')).join('\n');
          } else teamName = '';
        }
        const people = 1 + splitMembers(members).length;
        const fits = async () => {
          if (e.spots == null) return true;
          const [taken] = await select<{ n: number }>(
            `SELECT ${PEOPLE_SQL} AS n FROM event_signups WHERE event_slug = ? AND status <> 'rejected' AND user_id <> ?`,
            [slug.data, userId],
          );
          return Number(taken?.n ?? 0) + people <= e.spots;
        };

        const [existing] = await select<{ members: string }>('SELECT members FROM event_signups WHERE event_slug = ? AND user_id = ?', [slug.data, userId]);
        if (existing) {
          // Editar não muda a decisão da liderança; só pede vaga se o time cresceu
          if (people > 1 + splitMembers(existing.members).length && !(await fits())) return { code: 409, error: 'Não há vagas para o time todo' };
          await tx(
            'UPDATE event_signups SET team_name = ?, game_nick = ?, contact = ?, notes = ?, members = ? WHERE event_slug = ? AND user_id = ?',
            [teamName, b.gameNick, b.contact, b.notes, members, slug.data, userId],
          );
          return null;
        }
        if (!(await fits())) return { code: 409, error: 'Vagas esgotadas' };
        await tx(
          'INSERT INTO event_signups (event_slug, user_id, team_name, game_nick, contact, notes, members) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [slug.data, userId, teamName, b.gameNick, b.contact, b.notes, members],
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

  // Sorteio de times: ver, sortear (ou sortear de novo) e renomear.
  app.get<{ Params: { slug: string } }>('/owner/draws/:slug', { preHandler: requireManager }, async (req) => ({
    draw: await getDraw(req.params.slug),
  }));

  app.post<{ Params: { slug: string } }>('/owner/draws/:slug', { preHandler: requireManager }, async (req, reply) => {
    const slug = slugSchema.safeParse(req.params.slug);
    if (!slug.success) return reply.code(404).send({ error: 'Evento não encontrado' });
    const draw = await runDraw(slug.data, true);
    if ('error' in draw) return reply.code(400).send({ error: draw.error });
    await run('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)', [req.currentUser!.username, 'times sorteados', slug.data, '']);
    return { draw };
  });

  app.patch<{ Params: { slug: string } }>('/owner/draws/:slug', { preHandler: requireManager }, async (req, reply) => {
    const body = renameSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: firstIssue(body.error) });
    const draw = await getDraw(req.params.slug);
    const team = draw?.teams[body.data.index];
    if (!draw || !team) return reply.code(404).send({ error: 'Time não encontrado' });
    team.name = body.data.name;
    await run('UPDATE event_draws SET data = ? WHERE event_slug = ?', [JSON.stringify(draw), req.params.slug]);
    return { draw };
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
