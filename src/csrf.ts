import type { FastifyReply, FastifyRequest } from 'fastify';
import { env, isProd } from './env.js';

const allowed = new Set(env.WEB_ORIGIN.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean));
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Trava extra para rotas que mexem em dinheiro (AV9coins): além do cookie SameSite, o navegador
 * não pode estar vindo de outro site. Pedido sem Origin (curl, servidor do site) passa; esse caso
 * já precisa do cookie de sessão, que outro site não consegue mandar.
 */
export async function sameSiteOnly(req: FastifyRequest, reply: FastifyReply) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return reply.code(403).send({ error: 'Origem não permitida' });
  const origin = req.headers.origin;
  if (!origin) return;
  const clean = origin.replace(/\/$/, '');
  if (allowed.has(clean)) return;
  if (!isProd) {
    try {
      if (loopback.has(new URL(clean).hostname)) return;
    } catch {
      /* cai no bloqueio */
    }
  }
  return reply.code(403).send({ error: 'Origem não permitida' });
}
