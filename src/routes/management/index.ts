import type { FastifyInstance } from 'fastify';
import { requireManager } from '../../auth.js';
import backupRoutes from './backups.js';
import badgeRoutes from './badges.js';
import overviewRoutes from './overview.js';
import userRoutes from './users.js';
import whitelistReviewRoutes from './whitelist.js';

/** Tudo de /owner. Cada domínio mora no próprio arquivo; a trava de gestor vale para todos. */
export default async function managementRoutes(app: FastifyInstance) {
  // Vale para TODA rota deste plugin, sem olhar a URL. Antes o guarda comparava req.url com '/owner', mas o
  // roteador decodifica o caminho: '/%6fwner/users' chegava na rota e passava sem login.
  app.addHook('preHandler', requireManager);

  await app.register(overviewRoutes);
  await app.register(userRoutes);
  await app.register(whitelistReviewRoutes);
  await app.register(badgeRoutes);
  await app.register(backupRoutes);
}
