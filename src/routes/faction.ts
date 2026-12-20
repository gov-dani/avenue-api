import type { FastifyInstance } from 'fastify';
import { publicRole } from '../badges.js';
import { membersQuerySchema } from '../schemas.js';
import { fetchLiveMany, type TwitchStream } from '../twitch.js';
import { twitchCredentials } from '../twitch-store.js';
import { ROLE_RANK, WHITELISTED_SQL, listUsers, toCard, toPublic } from '../users.js';

export default async function factionRoutes(app: FastifyInstance) {
  app.get('/faction/members', async (req, reply) => {
    const parsed = membersQuerySchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'Filtro inválido' });
    const { q, role } = parsed.data;

    const rows = await listUsers(`u.role != 'visitante' AND ${WHITELISTED_SQL}`);

    const needle = q?.toLowerCase();
    return rows
      .filter((u) => !role || publicRole(u) === role)
      .filter(
        (u) =>
          !needle ||
          u.username.toLowerCase().includes(needle) ||
          u.display_name.toLowerCase().includes(needle),
      )
      .sort(
        (a, b) =>
          ROLE_RANK[publicRole(b)] - ROLE_RANK[publicRole(a)] || a.display_name.localeCompare(b.display_name),
      )
      .map(toCard);
  });

  // Creators (quem tem a badge "Creator", dada em /owner) e quem deles está ao vivo na Twitch agora
  app.get('/creators', async (req) => {
    const rows = (await listUsers(WHITELISTED_SQL)).filter((u) => u.badges.includes('creator'));

    let live = new Map<string, TwitchStream>();
    const creds = twitchCredentials();
    const ids = rows.flatMap((u) => (u.twitch_id ? [u.twitch_id] : []));
    if (creds && ids.length > 0) {
      // Twitch fora do ar não derruba a página: todo mundo aparece offline
      live = await fetchLiveMany(ids, creds).catch((err: unknown) => {
        req.log.warn(err, 'não foi possível consultar as lives dos creators');
        return new Map<string, TwitchStream>();
      });
    }

    return rows
      .map((u) => {
        const p = toPublic(u);
        return {
          ...toCard(u),
          bio: p.bio,
          links: p.links,
          twitch: p.twitch && { login: p.twitch.login, url: p.twitch.url },
          tiktokUrl: p.tiktok?.username ? p.tiktok.url : '',
          live: (u.twitch_id && live.get(u.twitch_id)) || null,
        };
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.live)) - Number(Boolean(a.live)) ||
          (b.live?.viewers ?? 0) - (a.live?.viewers ?? 0) ||
          a.displayName.localeCompare(b.displayName),
      );
  });

  // Perfis mais visitados. Quem escondeu a contagem não entra no ranking.
  app.get('/ranking', async () => {
    const rows = await listUsers(
      `${WHITELISTED_SQL} AND p.show_views = 1 AND u.views > 0`,
      'u.views DESC, u.id',
    );
    return rows.slice(0, 10).map((u) => ({ ...toCard(u), views: u.views }));
  });
}
