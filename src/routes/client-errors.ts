import type { FastifyInstance } from 'fastify';
import { clean, report } from '../monitor.js';

export default async function clientErrorRoutes(app: FastifyInstance) {
  // Erros do navegador (tela quebrada, exceção no React). Sem login e limitado, então vira só linha de log.
  app.post('/client-errors', { bodyLimit: 8_000, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const entry = { message: clean(b.message, 300), stack: clean(b.stack, 1500), page: clean(b.page, 200), digest: clean(b.digest, 60) };
    if (entry.message) {
      req.log.warn({ client: entry }, 'erro no navegador');
      report(new Error(entry.message), { client: entry });
    }
    return reply.code(204).send();
  });
}
