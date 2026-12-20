import { run } from '../../db.js';
import { grantedKeys } from '../../badges.js';
import { isLinked, isWhitelisted, toPrivate, type UserRow } from '../../users.js';

/** Registra no histórico (/owner/audit) o que a gestão fez. */
export const audit = (actor: UserRow, action: string, target = '', detail = '') =>
  run('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)', [
    actor.username,
    action,
    target.slice(0, 64),
    detail.slice(0, 300),
  ]);

export const asCard = (u: UserRow) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  avatarUrl: u.avatar_url,
  role: u.role,
  grants: grantedKeys(u),
  discordId: u.discord_id,
  linked: isLinked(u),
  whitelisted: isWhitelisted(u),
  views: u.views,
  createdAt: u.created_at,
});

export const asDetail = (u: UserRow) => ({ ...toPrivate(u), ...asCard(u) });

export const ts = (sql: string) => Date.parse(`${sql.replace(' ', 'T')}Z`);

