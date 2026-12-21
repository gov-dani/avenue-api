import type { FastifyInstance } from 'fastify';
import { requireUser } from '../auth.js';
import { queryOne, run } from '../db.js';
import { createLinkSchema, RESERVED_USERNAMES } from '../schemas.js';
import { findById, isWhitelisted, toPrivate } from '../users.js';

/** Cria o link público da pessoa: ela escolhe o @ e o perfil entra no ar na hora. */
export default async function linkRoutes(app: FastifyInstance) {
  app.post(
    '/me/link',
    { preHandler: requireUser, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const me = req.currentUser!;
      if (isWhitelisted(me)) return reply.code(409).send({ error: 'Você já tem um link' });

      const parsed = createLinkSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]!.message });
      const { username } = parsed.data;

      if (RESERVED_USERNAMES.has(username.toLowerCase())) return reply.code(409).send({ error: 'Esse @usuário é reservado' });
      const taken = await queryOne('SELECT 1 FROM users WHERE username = ? AND id != ?', [username, me.id]);
      if (taken) return reply.code(409).send({ error: 'Esse @usuário já está em uso' });

      // A coluna `whitelisted` hoje só indica que a pessoa já criou o link
      await run('UPDATE users SET username = ?, whitelisted = 1 WHERE id = ?', [username, me.id]);
      return reply.code(201).send(toPrivate((await findById(me.id))!));
    },
  );
}
