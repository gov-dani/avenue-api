import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { open, seal } from '../crypto.js';
import { optionalUser, requireUser, requireWhitelisted } from '../auth.js';
import { query, queryOne, run } from '../db.js';
import { listNotices, notifyUser, unreadMessages, unreadNotices } from '../inbox.js';
import { pushEnabled, pushTo } from '../push.js';
import { isPushEndpoint } from '../push-hosts.js';
import { env } from '../env.js';
import { firstIssue } from '../schemas.js';
import { canManage, WHITELISTED_SQL } from '../users.js';

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
const idOf = (raw: string) => (/^\d{1,9}$/.test(raw) ? Number(raw) : 0);
const iso = (sql: string) => `${sql.replace(' ', 'T')}Z`;
const likeTerm = (q: string) => `%${q.trim().slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`;

async function viewerOf(req: FastifyRequest) {
  return optionalUser(req);
}

const commentSchema = z.object({ body: z.string().trim().min(1, 'Escreva algo').max(300, 'Até 300 caracteres') });
const messageSchema = z.object({ body: z.string().trim().min(1, 'Escreva algo').max(1000, 'Até 1000 caracteres') });

interface Author {
  username: string;
  display_name: string;
  avatar_url: string;
}
const author = (r: Author) => ({ username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url });

/** Já existe bloqueio entre as duas pessoas, em qualquer direção? */
const blockedBetween = async (a: number, b: number) =>
  Boolean(await queryOne('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', [a, b, b, a]));

export default async function socialRoutes(app: FastifyInstance) {
  // ---- Comentários nas fotos da galeria ----
  const visiblePhoto = (username: string, photoId: number) =>
    queryOne<{ id: number; owner_id: number }>(
      `SELECT ph.id, u.id AS owner_id FROM user_photos ph
       JOIN users u ON u.id = ph.user_id JOIN user_profiles pr ON pr.user_id = u.id
       WHERE ${WHITELISTED_SQL} AND u.username = ? AND ph.id = ? AND ph.hidden = 0 AND pr.v2_show_photos = 1`,
      [username, photoId],
    );

  app.get<{ Params: { username: string; photoId: string } }>(
    '/profiles/:username/photos/:photoId/comments',
    { config: limit(90) },
    async (req, reply) => {
      const photo = await visiblePhoto(req.params.username, idOf(req.params.photoId));
      if (!photo) return reply.code(404).send({ error: 'Foto não encontrada' });
      const viewer = await viewerOf(req);
      const rows = await query<Author & { id: number; user_id: number; body: string; created_at: string }>(
        `SELECT c.id, c.user_id, c.body, c.created_at, u.username, p.display_name, p.avatar_url
         FROM photo_comments c JOIN users u ON u.id = c.user_id JOIN user_profiles p ON p.user_id = c.user_id
         WHERE c.photo_id = ? ORDER BY c.id DESC LIMIT 100`,
        [photo.id],
      );
      return rows.map((r) => ({
        id: r.id,
        body: r.body,
        createdAt: iso(r.created_at),
        author: author(r),
        canDelete: Boolean(viewer && (viewer.id === r.user_id || viewer.id === photo.owner_id || canManage(viewer))),
      }));
    },
  );

  app.post<{ Params: { username: string; photoId: string } }>(
    '/profiles/:username/photos/:photoId/comments',
    { preHandler: requireWhitelisted, config: limit(12) },
    async (req, reply) => {
      const parsed = commentSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
      const photo = await visiblePhoto(req.params.username, idOf(req.params.photoId));
      if (!photo) return reply.code(404).send({ error: 'Foto não encontrada' });
      const me = req.currentUser!;
      if (await blockedBetween(me.id, photo.owner_id)) return reply.code(403).send({ error: 'Você não pode comentar aqui' });
      const { insertId } = await run('INSERT INTO photo_comments (photo_id, user_id, body) VALUES (?, ?, ?)', [photo.id, me.id, parsed.data.body]);
      await notifyUser(photo.owner_id, 'photo_comment', `${me.display_name} comentou numa foto sua: ${parsed.data.body}`, `/${req.params.username}`, me.id);
      return reply.code(201).send({
        id: insertId,
        body: parsed.data.body,
        createdAt: new Date().toISOString(),
        author: { username: me.username, displayName: me.display_name, avatarUrl: me.avatar_url },
        canDelete: true,
      });
    },
  );

  app.delete<{ Params: { id: string } }>('/photo-comments/:id', { preHandler: requireUser, config: limit(40) }, async (req, reply) => {
    const row = await queryOne<{ user_id: number; owner_id: number }>(
      'SELECT c.user_id, ph.user_id AS owner_id FROM photo_comments c JOIN user_photos ph ON ph.id = c.photo_id WHERE c.id = ?',
      [idOf(req.params.id)],
    );
    if (!row) return reply.code(204).send();
    const me = req.currentUser!;
    if (me.id !== row.user_id && me.id !== row.owner_id && !canManage(me)) return reply.code(403).send({ error: 'Sem permissão' });
    await run('DELETE FROM photo_comments WHERE id = ?', [idOf(req.params.id)]);
    return reply.code(204).send();
  });

  // ---- Sino de notificações do site ----
  app.get('/notifications', { preHandler: requireUser }, async (req) => {
    const rows = await listNotices(req.currentUser!.id);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      text: r.text,
      link: r.link,
      createdAt: iso(r.created_at),
      fresh: r.read_at === null,
      author: r.username ? { username: r.username, displayName: r.display_name ?? r.username, avatarUrl: r.avatar_url ?? '' } : null,
    }));
  });

  app.get('/notifications/count', { preHandler: requireUser, config: limit(120) }, async (req) => {
    const me = req.currentUser!.id;
    const [notices, messages] = await Promise.all([unreadNotices(me), unreadMessages(me)]);
    return { notices, messages };
  });

  app.post('/notifications/read', { preHandler: requireUser, config: limit(30) }, async (req, reply) => {
    await run('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [req.currentUser!.id]);
    return reply.code(204).send();
  });

  // ---- Push: inscrever e cancelar o aparelho ----
  const subSchema = z.object({
    endpoint: z.string().url().max(512).refine(isPushEndpoint, 'Serviço de push não reconhecido'),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
  });

  app.get('/push/key', async () => ({ key: pushEnabled ? env.VAPID_PUBLIC_KEY : null }));

  app.post('/push/subscribe', { preHandler: requireUser, config: limit(20) }, async (req, reply) => {
    if (!pushEnabled) return reply.code(503).send({ error: 'Notificações push não estão ativas neste servidor' });
    const parsed = subSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Inscrição inválida' });
    const { endpoint, keys } = parsed.data;
    await run(
      'INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)',
      [req.currentUser!.id, endpoint, keys.p256dh, keys.auth],
    );
    return reply.code(204).send();
  });

  app.post('/push/unsubscribe', { preHandler: requireUser, config: limit(20) }, async (req, reply) => {
    const endpoint = (req.body as { endpoint?: unknown } | null)?.endpoint;
    if (typeof endpoint === 'string') await run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [req.currentUser!.id, endpoint]);
    return reply.code(204).send();
  });

  // ---- Mensagens diretas ----
  const findPerson = (username: string) =>
    queryOne<{ id: number; username: string; display_name: string; avatar_url: string }>(
      `SELECT u.id, u.username, p.display_name, p.avatar_url FROM users u JOIN user_profiles p ON p.user_id = u.id
       WHERE ${WHITELISTED_SQL} AND u.username = ?`,
      [username],
    );

  app.get('/messages', { preHandler: requireUser, config: limit(90) }, async (req) => {
    const me = req.currentUser!.id;
    const rows = await query<{ other: number; last_id: number; unread: number }>(
      `SELECT other, MAX(id) AS last_id, SUM(unread) AS unread FROM (
         SELECT IF(sender_id = ?, recipient_id, sender_id) AS other, id, (recipient_id = ? AND read_at IS NULL) AS unread
         FROM dm_messages WHERE sender_id = ? OR recipient_id = ?
       ) t GROUP BY other ORDER BY last_id DESC LIMIT 50`,
      [me, me, me, me],
    );
    if (!rows.length) return [];
    const [people, last] = await Promise.all([
      query<Author & { id: number }>('SELECT u.id, u.username, p.display_name, p.avatar_url FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.id IN (?)', [rows.map((r) => r.other)]),
      query<{ id: number; body: string; created_at: string; sender_id: number }>('SELECT id, body, created_at, sender_id FROM dm_messages WHERE id IN (?)', [rows.map((r) => r.last_id)]),
    ]);
    return rows.flatMap((r) => {
      const p = people.find((x) => x.id === r.other);
      const m = last.find((x) => x.id === r.last_id);
      if (!p || !m) return [];
      return [{ person: author(p), last: { body: open(m.body), createdAt: iso(m.created_at), mine: m.sender_id === me }, unread: Number(r.unread) }];
    });
  });

  app.get<{ Params: { username: string }; Querystring: { after?: string } }>(
    '/messages/:username',
    { preHandler: requireUser, config: limit(240) },
    async (req, reply) => {
      const other = await findPerson(req.params.username);
      if (!other) return reply.code(404).send({ error: 'Pessoa não encontrada' });
      const me = req.currentUser!.id;
      const after = idOf(req.query.after ?? '');
      const rows = await query<{ id: number; sender_id: number; body: string; created_at: string }>(
        `SELECT id, sender_id, body, created_at FROM (
           SELECT id, sender_id, body, created_at FROM dm_messages
           WHERE ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)) AND id > ?
           ORDER BY id DESC LIMIT 100
         ) t ORDER BY id`,
        [me, other.id, other.id, me, after],
      );
      await run('UPDATE dm_messages SET read_at = UTC_TIMESTAMP() WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL', [me, other.id]);
      const [iBlocked, blockedMe] = await Promise.all([
        queryOne('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [me, other.id]),
        queryOne('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [other.id, me]),
      ]);
      return {
        person: author(other),
        blocked: Boolean(iBlocked),
        blockedByThem: Boolean(blockedMe),
        messages: rows.map((r) => ({ id: r.id, body: open(r.body), createdAt: iso(r.created_at), mine: r.sender_id === me })),
      };
    },
  );

  app.post<{ Params: { username: string } }>('/messages/:username', { preHandler: requireWhitelisted, config: limit(20) }, async (req, reply) => {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const other = await findPerson(req.params.username);
    if (!other) return reply.code(404).send({ error: 'Pessoa não encontrada' });
    const me = req.currentUser!;
    if (other.id === me.id) return reply.code(400).send({ error: 'Você não pode mandar mensagem para si mesmo' });
    if (await blockedBetween(me.id, other.id)) return reply.code(403).send({ error: 'Não é possível enviar mensagem para essa pessoa' });
    const { insertId } = await run('INSERT INTO dm_messages (sender_id, recipient_id, body) VALUES (?, ?, ?)', [me.id, other.id, seal(parsed.data.body)]);
    void pushTo(other.id, { title: me.display_name, body: parsed.data.body, url: `/mensagens/${me.username}` }).catch(() => {});
    return reply.code(201).send({ id: insertId, body: parsed.data.body, createdAt: new Date().toISOString(), mine: true });
  });

  for (const method of ['PUT', 'DELETE'] as const) {
    app.route<{ Params: { username: string } }>({
      method,
      url: '/users/:username/block',
      preHandler: requireUser,
      config: limit(30),
      handler: async (req, reply) => {
        const target = await queryOne<{ id: number }>('SELECT id FROM users WHERE username = ?', [req.params.username]);
        if (!target) return reply.code(404).send({ error: 'Pessoa não encontrada' });
        const me = req.currentUser!.id;
        if (target.id === me) return reply.code(400).send({ error: 'Você não pode bloquear a si mesmo' });
        if (method === 'PUT') await run('INSERT IGNORE INTO user_blocks (blocker_id, blocked_id) VALUES (?, ?)', [me, target.id]);
        else await run('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [me, target.id]);
        return { blocked: method === 'PUT' };
      },
    });
  }

  // ---- Busca global: membros, posts, eventos e comunicados ----
  app.get<{ Querystring: { q?: string; game?: string; role?: string } }>('/search', { config: limit(40) }, async (req, reply) => {
    const q = (req.query.q ?? '').trim().replace(/^@/, '').slice(0, 60);
    const game = (req.query.game ?? '').trim().slice(0, 60);
    const role = (req.query.role ?? '').trim();
    if (!q && !game && !role) return { members: [], posts: [], events: [], announcements: [] };
    if (role && !['membro', 'equipe', 'lider', 'fundador'].includes(role)) return reply.code(400).send({ error: 'Cargo inválido' });

    const where: string[] = [WHITELISTED_SQL];
    const params: unknown[] = [];
    if (q) {
      where.push('(u.username LIKE ? OR p.display_name LIKE ? OR p.bio LIKE ?)');
      const t = likeTerm(q);
      params.push(t, t, t);
    }
    if (game) {
      where.push('EXISTS (SELECT 1 FROM user_games g WHERE g.user_id = u.id AND g.name LIKE ?)');
      params.push(likeTerm(game));
    }
    if (role) {
      where.push('u.role = ?');
      params.push(role);
    }
    const members = await query<Author & { role: string; bio: string }>(
      `SELECT u.username, u.role, p.display_name, p.avatar_url, p.bio FROM users u JOIN user_profiles p ON p.user_id = u.id
       WHERE ${where.join(' AND ')} ORDER BY u.views DESC, u.username LIMIT 24`,
      params,
    );
    // Posts, eventos e comunicados só entram quando há texto; os filtros de jogo e cargo valem para pessoas
    if (!q) return { members: members.map(presentMember), posts: [], events: [], announcements: [] };

    const term = likeTerm(q);
    const [posts, content] = await Promise.all([
      query<Author & { id: number; body: string; created_at: string }>(
        `SELECT t.id, t.body, t.created_at, u.username, p.display_name, p.avatar_url FROM posts t
         JOIN users u ON u.id = t.user_id JOIN user_profiles p ON p.user_id = t.user_id
         WHERE ${WHITELISTED_SQL} AND t.body LIKE ? ORDER BY t.id DESC LIMIT 8`,
        [term],
      ),
      query<{ kind: string; slug: string; data: string }>(
        "SELECT kind, slug, data FROM site_content WHERE kind IN ('event', 'announcement') AND data LIKE ? LIMIT 20",
        [term],
      ),
    ]);
    const needle = q.toLowerCase();
    const pick = (kind: string) =>
      content.flatMap((c) => {
        if (c.kind !== kind) return [];
        const d = JSON.parse(c.data) as { title?: string; summary?: string; description?: string };
        const title = d.title ?? c.slug;
        return `${title} ${d.summary ?? ''} ${d.description ?? ''}`.toLowerCase().includes(needle) ? [{ slug: c.slug, title, summary: d.summary ?? d.description ?? '' }] : [];
      });
    return {
      members: members.map(presentMember),
      posts: posts.map((r) => ({ id: r.id, body: r.body, createdAt: iso(r.created_at), author: author(r) })),
      events: pick('event'),
      announcements: pick('announcement'),
    };
  });
}

const presentMember = (r: Author & { role: string; bio: string }) => ({ ...author(r), role: r.role, bio: r.bio });
