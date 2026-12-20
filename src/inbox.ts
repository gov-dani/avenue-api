import { query, queryOne, run } from './db.js';
import { pushTo } from './push.js';

export type NoticeKind = 'photo_comment' | 'achievement' | 'xp' | 'mission' | 'invite' | 'poll' | 'gift';

/** Avisa alguém no sino do site. Nunca avisa a pessoa de uma ação dela mesma. */
export async function notifyUser(userId: number, kind: NoticeKind, text: string, link: string, actorId: number | null = null) {
  if (actorId === userId) return;
  await run('INSERT INTO notifications (user_id, kind, actor_id, text, link) VALUES (?, ?, ?, ?, ?)', [
    userId,
    kind,
    actorId,
    text.slice(0, 200),
    link.slice(0, 200),
  ]);
  void pushTo(userId, { title: 'Avenue', body: text, url: link || '/' }).catch(() => {});
}

export async function unreadNotices(userId: number) {
  const row = await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId]);
  return Number(row?.n ?? 0);
}

export async function unreadMessages(userId: number) {
  const row = await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM dm_messages WHERE recipient_id = ? AND read_at IS NULL', [userId]);
  return Number(row?.n ?? 0);
}

export interface NoticeRow {
  id: number;
  kind: string;
  text: string;
  link: string;
  created_at: string;
  read_at: string | null;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export const listNotices = (userId: number) =>
  query<NoticeRow>(
    `SELECT n.id, n.kind, n.text, n.link, n.created_at, n.read_at, u.username, p.display_name, p.avatar_url
     FROM notifications n
     LEFT JOIN users u ON u.id = n.actor_id
     LEFT JOIN user_profiles p ON p.user_id = n.actor_id
     WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 40`,
    [userId],
  );
