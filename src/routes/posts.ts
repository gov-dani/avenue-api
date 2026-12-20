import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { optionalUser, requireUser, requireWhitelisted } from '../auth.js';
import { query, queryOne, run } from '../db.js';
import { env } from '../env.js';
import { firstIssue } from '../schemas.js';
import { canManage, WHITELISTED_SQL } from '../users.js';

const PAGE = 15;

/** Fotos e vídeos vão direto do navegador para o Cloudinary; aqui só entram endereços da nossa conta. */
function isOurMedia(type: 'image' | 'video', url: string): boolean {
  const cloud = env.CLOUDINARY_CLOUD_NAME;
  if (!cloud || !url.startsWith(`https://res.cloudinary.com/${cloud}/${type}/upload/`)) return false;
  return /^[\w./-]+$/.test(url.slice('https://'.length)) && !url.includes('..');
}

const mediaSchema = z
  .object({ type: z.enum(['image', 'video']), url: z.string().max(500) })
  .refine((m) => isOurMedia(m.type, m.url), 'Arquivo inválido');

const postSchema = z
  .object({
    body: z.string().trim().max(500, 'O post pode ter até 500 caracteres').default(''),
    media: z.array(mediaSchema).max(4, 'Até 4 arquivos por post').default([]),
    parentId: z.number().int().positive().nullish(),
  })
  .refine((p) => p.body || p.media.length, 'Escreva algo ou anexe uma foto ou vídeo');

interface PostRow {
  id: number;
  parent_id: number | null;
  body: string;
  media: string;
  created_at: string;
  user_id: number;
  username: string;
  display_name: string;
  avatar_url: string;
  likes: number;
  replies: number;
  liked: number;
}

// O primeiro "?" é sempre o id de quem está vendo (0 = visitante), para saber o que ele já curtiu
const SELECT = `
  SELECT t.id, t.parent_id, t.body, t.media, t.created_at, t.user_id, u.username, p.display_name, p.avatar_url,
    (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = t.id) AS likes,
    (SELECT COUNT(*) FROM posts r WHERE r.parent_id = t.id) AS replies,
    EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = t.id AND l.user_id = ?) AS liked
  FROM posts t
  JOIN users u ON u.id = t.user_id
  JOIN user_profiles p ON p.user_id = t.user_id
  WHERE ${WHITELISTED_SQL}`;

async function viewerOf(req: FastifyRequest) {
  return optionalUser(req);
}

type Viewer = Awaited<ReturnType<typeof viewerOf>>;

const present = (r: PostRow, viewer: Viewer) => ({
  id: r.id,
  parentId: r.parent_id,
  body: r.body,
  media: JSON.parse(r.media) as { type: 'image' | 'video'; url: string }[],
  createdAt: `${r.created_at.replace(' ', 'T')}Z`,
  author: { username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url },
  likes: Number(r.likes),
  replies: Number(r.replies),
  liked: Boolean(r.liked),
  canDelete: Boolean(viewer && (viewer.id === r.user_id || canManage(viewer))),
});

/** Termo para LIKE, com os curingas do próprio usuário escapados. */
const likeTerm = (q: string) => `%${q.trim().slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`;

const idOf = (raw: string) => (/^\d{1,9}$/.test(raw) ? Number(raw) : 0);
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export default async function postRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Record<string, string | undefined> }>('/posts', async (req, reply) => {
    const viewer = await viewerOf(req);
    const me = viewer?.id ?? 0;
    const { user, kind = 'posts', tab, q } = req.query;
    const where: string[] = [];
    const params: unknown[] = [me];

    if (user) {
      if (kind === 'likes') where.push('t.id IN (SELECT l.post_id FROM post_likes l JOIN users lu ON lu.id = l.user_id WHERE lu.username = ?)');
      else {
        where.push('u.username = ?');
        if (kind === 'replies') where.push('t.parent_id IS NOT NULL');
        else if (kind === 'media') where.push("t.media <> '[]'");
        else where.push('t.parent_id IS NULL');
      }
      params.push(user);
    } else if (q?.trim()) {
      where.push('t.body LIKE ?');
      params.push(likeTerm(q));
    } else {
      where.push('t.parent_id IS NULL');
      if (tab === 'following') {
        if (!viewer) return reply.code(401).send({ error: 'Não autenticado' });
        where.push('(t.user_id = ? OR t.user_id IN (SELECT followed_id FROM user_follows WHERE follower_id = ?))');
        params.push(me, me);
      }
    }
    const before = idOf(req.query.before ?? '');
    if (before) {
      where.push('t.id < ?');
      params.push(before);
    }
    const rows = await query<PostRow>(`${SELECT} AND ${where.join(' AND ')} ORDER BY t.id DESC LIMIT ${PAGE + 1}`, params);
    const items = rows.slice(0, PAGE).map((r) => present(r, viewer));
    return { items, next: rows.length > PAGE ? items.at(-1)!.id : null };
  });

  app.get<{ Params: { id: string } }>('/posts/:id', async (req, reply) => {
    const viewer = await viewerOf(req);
    const id = idOf(req.params.id);
    const row = await queryOne<PostRow>(`${SELECT} AND t.id = ?`, [viewer?.id ?? 0, id]);
    if (!row) return reply.code(404).send({ error: 'Post não encontrado' });
    const replies = await query<PostRow>(`${SELECT} AND t.parent_id = ? ORDER BY t.id LIMIT 300`, [viewer?.id ?? 0, id]);
    return { post: present(row, viewer), replies: replies.map((r) => present(r, viewer)) };
  });

  const PEOPLE = `
    SELECT u.username, p.display_name AS displayName, p.avatar_url AS avatarUrl, p.bio,
      EXISTS (SELECT 1 FROM user_follows f WHERE f.followed_id = u.id AND f.follower_id = ?) AS following
    FROM users u JOIN user_profiles p ON p.user_id = u.id
    WHERE ${WHITELISTED_SQL}`;
  type PersonRow = { username: string; displayName: string; avatarUrl: string; bio: string; following: number };
  const people = (rows: PersonRow[]) => rows.map((r) => ({ ...r, following: Boolean(r.following) }));
  const findPerson = (username: string) =>
    queryOne<{ id: number }>(`SELECT u.id FROM users u WHERE ${WHITELISTED_SQL} AND u.username = ?`, [username]);

  app.get<{ Params: { username: string } }>('/feed/users/:username', async (req, reply) => {
    const viewer = await viewerOf(req);
    const row = await queryOne<Record<string, string | number>>(
      `SELECT u.id, u.username, p.display_name AS displayName, p.avatar_url AS avatarUrl, p.banner_url AS bannerUrl, p.bio, p.location,
        u.created_at AS joinedAt,
        (SELECT COUNT(*) FROM posts t WHERE t.user_id = u.id AND t.parent_id IS NULL) AS posts,
        (SELECT COUNT(*) FROM user_follows f WHERE f.followed_id = u.id) AS followers,
        (SELECT COUNT(*) FROM user_follows f WHERE f.follower_id = u.id) AS following,
        EXISTS (SELECT 1 FROM user_follows f WHERE f.followed_id = u.id AND f.follower_id = ?) AS isFollowing
       FROM users u JOIN user_profiles p ON p.user_id = u.id
       WHERE ${WHITELISTED_SQL} AND u.username = ?`,
      [viewer?.id ?? 0, req.params.username],
    );
    if (!row) return reply.code(404).send({ error: 'Perfil não encontrado' });
    const { id, ...rest } = row;
    return {
      ...rest,
      joinedAt: `${String(row.joinedAt).replace(' ', 'T')}Z`,
      posts: Number(row.posts),
      followers: Number(row.followers),
      following: Number(row.following),
      isFollowing: Boolean(row.isFollowing),
      isMe: viewer?.id === id,
    };
  });

  for (const method of ['PUT', 'DELETE'] as const) {
    app.route<{ Params: { username: string } }>({
      method,
      url: '/feed/users/:username/follow',
      preHandler: requireUser,
      config: limit(40),
      handler: async (req, reply) => {
        const target = await findPerson(req.params.username);
        if (!target) return reply.code(404).send({ error: 'Perfil não encontrado' });
        const me = req.currentUser!.id;
        if (target.id === me) return reply.code(400).send({ error: 'Você não pode seguir a si mesmo' });
        if (method === 'PUT') {
          await run('INSERT IGNORE INTO user_follows (follower_id, followed_id) VALUES (?, ?)', [me, target.id]);
          await run("INSERT IGNORE INTO engagement_first (user_id, kind, target_id) VALUES (?, 'follow', ?)", [me, target.id]);
        }
        else await run('DELETE FROM user_follows WHERE follower_id = ? AND followed_id = ?', [me, target.id]);
        const c = await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM user_follows WHERE followed_id = ?', [target.id]);
        return { isFollowing: method === 'PUT', followers: Number(c?.n ?? 0) };
      },
    });
  }

  app.get<{ Querystring: { q?: string } }>('/feed/people', async (req) => {
    const viewer = await viewerOf(req);
    const q = req.query.q?.trim().replace(/^@/, '');
    if (q) {
      const term = likeTerm(q);
      return people(await query<PersonRow>(`${PEOPLE} AND (u.username LIKE ? OR p.display_name LIKE ?) ORDER BY u.username LIMIT 20`, [viewer?.id ?? 0, term, term]));
    }
    // Sem busca: sugestões de quem seguir
    const me = viewer?.id ?? 0;
    return people(await query<PersonRow>(
      `${PEOPLE} AND u.id <> ? AND u.id NOT IN (SELECT followed_id FROM user_follows WHERE follower_id = ?)
       ORDER BY (SELECT COUNT(*) FROM user_follows f WHERE f.followed_id = u.id) DESC, u.id LIMIT 4`,
      [me, me, me],
    ));
  });

  app.get('/feed/trends', async () => {
    const rows = await query<{ body: string }>(
      "SELECT body FROM posts WHERE body LIKE '%#%' AND created_at > UTC_TIMESTAMP() - INTERVAL 7 DAY ORDER BY id DESC LIMIT 800",
    );
    const count = new Map<string, number>();
    for (const { body } of rows) {
      const tags = new Set([...body.matchAll(/#([\p{L}\p{N}_]{2,40})/gu)].map((m) => m[1]!.toLowerCase()));
      for (const t of tags) count.set(t, (count.get(t) ?? 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([tag, posts]) => ({ tag, posts }));
  });

  // Notificações são montadas na hora: curtidas, respostas e seguidores novos
  const EVENTS = `
    SELECT 'like' AS kind, l.user_id AS actor, t.id AS post_id, t.body AS text, l.created_at AS at
      FROM post_likes l JOIN posts t ON t.id = l.post_id WHERE t.user_id = ? AND l.user_id <> t.user_id
    UNION ALL
    SELECT 'reply', r.user_id, t.id, r.body, r.created_at
      FROM posts r JOIN posts t ON t.id = r.parent_id WHERE t.user_id = ? AND r.user_id <> t.user_id
    UNION ALL
    SELECT 'follow', f.follower_id, NULL, '', f.created_at
      FROM user_follows f WHERE f.followed_id = ?`;

  app.get('/feed/notifications', { preHandler: requireUser }, async (req) => {
    const me = req.currentUser!.id;
    const rows = await query<{ kind: string; post_id: number | null; text: string; at: string; username: string; display_name: string; avatar_url: string; fresh: number }>(
      `SELECT e.*, u.username, p.display_name, p.avatar_url,
         e.at > COALESCE((SELECT seen_at FROM feed_seen WHERE user_id = ?), '2000-01-01') AS fresh
       FROM (${EVENTS}) e JOIN users u ON u.id = e.actor JOIN user_profiles p ON p.user_id = e.actor
       WHERE ${WHITELISTED_SQL} ORDER BY e.at DESC LIMIT 60`,
      [me, me, me, me],
    );
    await run('INSERT INTO feed_seen (user_id, seen_at) VALUES (?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE seen_at = VALUES(seen_at)', [me]);
    return rows.map((r) => ({
      kind: r.kind,
      postId: r.post_id,
      text: r.text,
      createdAt: `${r.at.replace(' ', 'T')}Z`,
      fresh: Boolean(r.fresh),
      author: { username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url },
    }));
  });

  app.get('/feed/notifications/count', { preHandler: requireUser }, async (req) => {
    const me = req.currentUser!.id;
    const row = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (${EVENTS}) e JOIN users u ON u.id = e.actor
       WHERE ${WHITELISTED_SQL} AND e.at > COALESCE((SELECT seen_at FROM feed_seen WHERE user_id = ?), '2000-01-01')`,
      [me, me, me, me],
    );
    return { count: Number(row?.n ?? 0) };
  });

  // Só quem pode postar recebe o destino dos uploads
  app.get('/me/posts/upload-config', { preHandler: requireWhitelisted }, async () => ({
    cloudName: env.CLOUDINARY_CLOUD_NAME ?? '',
    preset: env.CLOUDINARY_UPLOAD_PRESET ?? '',
  }));

  app.post('/posts', { preHandler: requireWhitelisted, config: limit(15) }, async (req, reply) => {
    const parsed = postSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const { body, media, parentId } = parsed.data;
    if (parentId) {
      const parent = await queryOne<{ parent_id: number | null }>('SELECT parent_id FROM posts WHERE id = ?', [parentId]);
      if (!parent) return reply.code(404).send({ error: 'Esse post não existe mais' });
      if (parent.parent_id) return reply.code(400).send({ error: 'Responda no post principal' });
    }
    const user = req.currentUser!;
    const { insertId } = await run('INSERT INTO posts (user_id, parent_id, body, media) VALUES (?, ?, ?, ?)', [
      user.id,
      parentId ?? null,
      body,
      JSON.stringify(media),
    ]);
    const row = (await queryOne<PostRow>(`${SELECT} AND t.id = ?`, [user.id, insertId]))!;
    return reply.code(201).send(present(row, user));
  });

  app.delete<{ Params: { id: string } }>('/posts/:id', { preHandler: requireUser, config: limit(30) }, async (req, reply) => {
    const id = idOf(req.params.id);
    const row = await queryOne<{ user_id: number }>('SELECT user_id FROM posts WHERE id = ?', [id]);
    if (!row) return reply.code(204).send();
    const user = req.currentUser!;
    if (row.user_id !== user.id && !canManage(user)) return reply.code(403).send({ error: 'Sem permissão' });
    // Curtidas e respostas saem junto (ON DELETE CASCADE)
    await run('DELETE FROM posts WHERE id = ?', [id]);
    return reply.code(204).send();
  });

  for (const method of ['PUT', 'DELETE'] as const) {
    app.route<{ Params: { id: string } }>({
      method,
      url: '/posts/:id/like',
      preHandler: requireUser,
      config: limit(60),
      handler: async (req, reply) => {
        const id = idOf(req.params.id);
        if (!(await queryOne('SELECT 1 FROM posts WHERE id = ?', [id]))) return reply.code(404).send({ error: 'Post não encontrado' });
        const params = [id, req.currentUser!.id];
        if (method === 'PUT') {
          await run('INSERT IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)', params);
          await run("INSERT IGNORE INTO engagement_first (user_id, kind, target_id) VALUES (?, 'like', ?)", [params[1], params[0]]);
        }
        else await run('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', params);
        const c = await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?', [id]);
        return { likes: Number(c?.n ?? 0), liked: method === 'PUT' };
      },
    });
  }
}
