import type { FastifyInstance } from 'fastify';
import { isGrantable } from '../../badges.js';
import { queryOne } from '../../db.js';
import { adminUserSchema, firstIssue, grantsSchema, themeAccessSchema, profileSchema, RESERVED_USERNAMES } from '../../schemas.js';
import { applySync, canManage, deleteUser, findByUsername, isLinked, listUsers, saveProfile, setBadges, setRole, setThemeAllowed, setUsername, setViews } from '../../users.js';
import { audit, asCard, asDetail } from './shared.js';

export default async function userRoutes(app: FastifyInstance) {
  // ---------- Usuários ----------
  app.get('/owner/users', async () => {
    const rows = await listUsers(undefined, 'u.created_at DESC');
    return rows.map(asCard);
  });

  app.get<{ Params: { username: string } }>('/owner/users/:username', async (req, reply) => {
    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });
    return asDetail(target);
  });

  // Edita o perfil inteiro de qualquer pessoa (mesmos campos e regras do painel)
  app.put<{ Params: { username: string } }>('/owner/users/:username/profile', async (req, reply) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });

    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });

    await saveProfile(target.id, parsed.data, isLinked(target));
    await applySync(target.id);
    await audit(req.currentUser!, 'perfil editado', target.username);
    return asDetail((await findByUsername(target.username))!);
  });

  // Cargo, @usuário (a URL do perfil) e visualizações
  app.patch<{ Params: { username: string } }>('/owner/users/:username', async (req, reply) => {
    const parsed = adminUserSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]!.message });
    const { role, username, views } = parsed.data;

    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });
    const actor = req.currentUser!;

    if (username && username !== target.username) {
      if (RESERVED_USERNAMES.has(username.toLowerCase())) {
        return reply.code(400).send({ error: 'Esse @usuário é reservado' });
      }
      const taken = await queryOne<{ id: number }>('SELECT id FROM users WHERE username = ? AND id != ?', [
        username,
        target.id,
      ]);
      if (taken) return reply.code(409).send({ error: 'Esse @usuário já está em uso' });
      await setUsername(target.id, username);
      await audit(actor, 'url alterada', target.username, `@${target.username} → @${username}`);
    }
    if (role && role !== target.role) {
      await setRole(target.id, role);
      await audit(actor, 'cargo alterado', target.username, `${target.role} → ${role}`);
    }
    if (views !== undefined && views !== target.views) {
      await setViews(target.id, views);
      await audit(actor, 'visualizações alteradas', target.username, `${target.views} → ${views}`);
    }

    return asDetail((await findByUsername(username ?? target.username))!);
  });

  app.put<{ Params: { username: string } }>('/owner/users/:username/badges', async (req, reply) => {
    const parsed = grantsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Badge inválida' });
    if (!parsed.data.badges.every(isGrantable)) return reply.code(400).send({ error: 'Badge inexistente' });

    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });

    const badges = [...new Set(parsed.data.badges)];
    await setBadges(target.id, badges);
    await audit(req.currentUser!, 'badges alteradas', target.username, badges.join(', ') || 'nenhuma');
    return asDetail((await findByUsername(target.username))!);
  });

  // Libera (ou tira) a permissão de mudar a cor do perfil
  app.put<{ Params: { username: string } }>('/owner/users/:username/theme-access', async (req, reply) => {
    const parsed = themeAccessSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Pedido inválido' });

    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });

    await setThemeAllowed(target.id, parsed.data.allowed);
    await audit(req.currentUser!, parsed.data.allowed ? 'cor liberada' : 'cor bloqueada', target.username);
    return asDetail((await findByUsername(target.username))!);
  });

  app.delete<{ Params: { username: string } }>('/owner/users/:username', async (req, reply) => {
    const target = await findByUsername(req.params.username);
    if (!target) return reply.code(404).send({ error: 'Usuário não encontrado' });
    if (canManage(target)) return reply.code(403).send({ error: 'Esta conta não pode ser apagada' });

    await deleteUser(target.id);
    await audit(req.currentUser!, 'conta apagada', target.username, target.display_name);
    return reply.code(204).send();
  });
}
