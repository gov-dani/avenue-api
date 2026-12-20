import type { FastifyInstance } from 'fastify';
import { customBadges, grantedKeys } from '../../badges.js';
import { ROLES, isLinked, listUsers, type UserRow } from '../../users.js';
import { ts } from './shared.js';

export default async function overviewRoutes(app: FastifyInstance) {
  // ---------- Visão geral ----------
  app.get('/owner/overview', async () => {
    const users = await listUsers();
    const week = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const byRole = Object.fromEntries(ROLES.map((r) => [r, users.filter((u) => u.role === r).length]));
    const mini = (u: UserRow) => ({
      username: u.username,
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      role: u.role,
      views: u.views,
      createdAt: u.created_at,
    });

    return {
      total: users.length,
      linked: users.filter(isLinked).length,
      newThisWeek: users.filter((u) => ts(u.created_at) >= week).length,
      views: users.reduce((n, u) => n + u.views, 0),
      grants: users.reduce((n, u) => n + grantedKeys(u).length, 0),
      customBadges: customBadges().length,
      byRole,
      topViewed: [...users].sort((a, b) => b.views - a.views).slice(0, 5).map(mini),
      recent: [...users].sort((a, b) => ts(b.created_at) - ts(a.created_at)).slice(0, 6).map(mini),
    };
  });
}
