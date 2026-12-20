import type { FastifyInstance } from 'fastify';
import { env } from '../env.js';
import { guard, POLICIES, type Service } from '../external.js';
import { optionalUser } from '../auth.js';
import { canManage } from '../users.js';

/** Qual serviço está configurado neste servidor (os que dependem de chave ficam "sem uso" sem ela). */
const configured: Record<Service, boolean> = {
  roblox: true,
  geocode: true,
  twitch: Boolean(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET),
  tiktok: Boolean(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET),
  valorant: Boolean(env.HENRIK_API_KEY),
};

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);

export default async function statusRoutes(app: FastifyInstance) {
  // Público: só o estado de cada serviço. Quem é da gestão vê também os números e o último erro.
  app.get('/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const viewer = await optionalUser(req);
    const detailed = Boolean(viewer && canManage(viewer));
    return {
      checkedAt: new Date().toISOString(),
      services: (Object.keys(POLICIES) as Service[]).map((id) => {
        const st = guard.stats[id];
        const base = { id, label: POLICIES[id].label, health: guard.health(id, configured[id]), lastOkAt: iso(st.lastOkAt) };
        return detailed
          ? { ...base, calls: st.calls, failures: st.failures, cacheHits: st.cacheHits, rateLimited: st.rateLimited, shortCircuited: st.shortCircuited, lastMs: st.lastMs, lastError: st.lastError, lastFailAt: iso(st.lastFailAt) }
          : base;
      }),
    };
  });
}
