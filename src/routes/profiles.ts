import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { env } from '../env.js';
import { queryOne, run } from '../db.js';
import { canPickTheme } from '../badges.js';
import { optionalSessionId, requireWhitelisted } from '../auth.js';
import { firstIssue, profileSchema, themeSchema } from '../schemas.js';
import { fetchActivity } from '../presence.js';
import { geocode } from '../v2.js';
import { refreshIfStale } from '../roblox-store.js';
import { refreshIfStale as refreshTwitch } from '../twitch-store.js';
import { refreshIfStale as refreshValorant } from '../valorant-store.js';
import { ownsDecoration, shopItemByUrl } from '../shop.js';

const FREE_DECORATIONS = new Set(['/decorations/butterflies.gif', '/decorations/roses.gif']);
import { WHITELISTED_SQL, applySync, findById, findByUsername, isLinked, isWhitelisted, saveProfile, setBadgePrefs, setTheme, toPrivate, toPublic } from '../users.js';

const VIEW_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_NEW_VIEWS_PER_HOUR = 300;

/** IPv4 inteiro; IPv6 só pelo /64, já que uma pessoa controla o bloco todo e giraria o final à vontade. */
export function ipKey(ip: string): string {
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4) return v4[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (ip.includes('::')) {
    const rest = tail ? tail.split(':') : [];
    while (groups.length + rest.length < 8) groups.push('0');
    groups.push(...rest);
  }
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

export default async function profileRoutes(app: FastifyInstance) {
  app.get<{ Params: { username: string } }>('/profiles/:username', async (req, reply) => {
    const user = await findByUsername(req.params.username);
    if (!user || !isWhitelisted(user)) return reply.code(404).send({ error: 'Perfil não encontrado' });
    // Dados do Roblox se atualizam sozinhos de tempos em tempos, sem fazer a visita esperar
    if (user.roblox_id) refreshIfStale(user.id, user.roblox_id).catch((err) => req.log.warn({ err }, 'roblox refresh'));
    if (user.twitch_id) refreshTwitch(user.id, user.twitch_id).catch((err) => req.log.warn({ err }, 'twitch refresh'));
    if (user.valorant_name) refreshValorant(user.id, user.valorant_name, user.valorant_tag).catch((err) => req.log.warn({ err }, 'valorant refresh'));
    return toPublic(user);
  });

  // Chamado pelo navegador, para não contar prefetch/bots do SSR.
  // Cada visitante conta uma vez a cada 24h; o dono do perfil nunca conta.
  // Quem está logado conta pela conta (trocar de IP/navegador não rende outra view);
  // anônimo conta pelo IP (sem User-Agent, que é trivial de variar).
  app.post<{ Params: { username: string } }>(
    '/profiles/:username/view',
    { config: { rateLimit: { max: 40, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const user = await findByUsername(req.params.username);
      if (!user || !isWhitelisted(user)) return reply.code(204).send();

      const viewerId = await optionalSessionId(req);
      if (viewerId === user.id) return reply.code(204).send();

      const identity = viewerId ? `u:${viewerId}` : `ip:${ipKey(req.ip)}`;
      const visitor = createHash('sha256').update(`${env.JWT_SECRET}|${identity}`).digest('hex').slice(0, 32);
      const now = Date.now();

      // Mesmo que alguém consiga muitos IPs, o perfil não ganha mais que isso por hora
      const recent = await queryOne<{ n: number }>(
        'SELECT COUNT(*) AS n FROM profile_views WHERE user_id = ? AND viewed_at > ?',
        [user.id, now - 60 * 60 * 1000],
      );
      if (Number(recent?.n ?? 0) >= MAX_NEW_VIEWS_PER_HOUR) return reply.code(204).send();

      // Insere ou renova o registro só se o último for de mais de 24h; mudou alguma linha = visita nova
      const res = await run(
        `INSERT INTO profile_views (user_id, visitor, viewed_at) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE viewed_at = IF(viewed_at < ?, VALUES(viewed_at), viewed_at)`,
        [user.id, visitor, now, now - VIEW_WINDOW_MS],
      );

      if (res.affectedRows > 0) await run('UPDATE users SET views = views + 1 WHERE id = ?', [user.id]);
      return reply.code(204).send();
    },
  );

  app.put('/me/profile', { preHandler: requireWhitelisted, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: firstIssue(parsed.error) });
    const p = parsed.data;

    const linked = isLinked(req.currentUser!);
    const id = req.currentUser!.id;
    // Decoração da loja só vale para quem comprou
    const shopDeco = shopItemByUrl(p.avatarDecoration);
    // Qualquer arquivo de /decorations que não seja da loja nem uma das antigas gratuitas é recusado
    if (p.avatarDecoration.startsWith('/decorations/') && !shopDeco && !FREE_DECORATIONS.has(p.avatarDecoration)) return reply.code(400).send({ error: 'Decoração inválida' });
    if (shopDeco && !(await ownsDecoration(id, shopDeco.id))) return reply.code(403).send({ error: 'Compre esta decoração na loja antes de usar' });
    const before = await queryOne<{ lat: string | null; location: string }>('SELECT lat, location FROM user_profiles WHERE user_id = ?', [id]);
    await saveProfile(id, p, linked);
    // O mapa do perfil acompanha a localização: só procura de novo se o texto mudou ou ainda não tem ponto
    if (p.location !== before?.location || (p.location && before.lat == null)) {
      const coords = await geocode(p.location);
      await run('UPDATE user_profiles SET lat = ?, lng = ? WHERE user_id = ?', [coords?.lat ?? null, coords?.lng ?? null, id]);
    }
    // O que está marcado para acompanhar o Discord vale mais que o texto enviado
    await applySync(req.currentUser!.id);
    return toPrivate((await findById(req.currentUser!.id))!);
  });

  // Selos do perfil: ordem e quais esconder (igual ao "personalizar badges" do Discord)
  app.put<{ Body: { order?: unknown; hidden?: unknown } }>('/me/badges', { preHandler: requireWhitelisted, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const list = (v: unknown) => (Array.isArray(v) && v.length <= 100 && v.every((k) => typeof k === 'string' && k.length <= 60 && !k.includes(',')) ? (v as string[]) : null);
    const order = list(req.body?.order);
    const hidden = list(req.body?.hidden);
    if (!order || !hidden) return reply.code(400).send({ error: 'Lista de selos inválida' });
    await setBadgePrefs(req.currentUser!, order, hidden);
    return toPrivate((await findById(req.currentUser!.id))!);
  });

  // Cor do perfil: só quem um owner liberou (ou está liberado por Discord ID)
  app.put('/me/theme', { preHandler: requireWhitelisted, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = themeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Cor inválida' });
    if (!canPickTheme(req.currentUser!)) return reply.code(403).send({ error: 'Você ainda não foi liberado para mudar a cor do perfil' });
    await setTheme(req.currentUser!.id, parsed.data.theme);
    return toPrivate((await findById(req.currentUser!.id))!);
  });

  // O que a pessoa está jogando/ouvindo agora. Fica separado do perfil para a página
  // carregar rápido e a presença atualizar sozinha.
  app.get<{ Params: { username: string } }>(
    '/profiles/:username/activity',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const user = await findByUsername(req.params.username);
      if (!user || !isWhitelisted(user) || !user.show_activity || !isLinked(user)) return reply.code(404).send({ error: 'Sem atividade' });
      return fetchActivity(user.discord_id);
    },
  );

  app.get('/stats', async () => {
    // SUM volta como texto (DECIMAL) no MySQL
    const row = (await queryOne<{ profiles: number; members: string | null }>(
      `SELECT COUNT(*) AS profiles,
              SUM(CASE WHEN role != 'visitante' THEN 1 ELSE 0 END) AS members
       FROM users u WHERE ${WHITELISTED_SQL}`,
    ))!;
    return { profiles: Number(row.profiles), members: Number(row.members ?? 0) };
  });
}
