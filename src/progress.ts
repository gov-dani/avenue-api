import { randomBytes } from 'node:crypto';
import { query, queryOne, run } from './db.js';
import { env } from './env.js';
import { eloFor } from './elo.js';
import { notifyUser } from './inbox.js';
import { WEEK_BONUS_XP, missionsFor, type Metric, type Mission } from './missions.js';
import { addDays, dayKey, streakOf, weekOf, type Week } from './period.js';
import { WHITELISTED_SQL } from './users.js';
import { XP, awardXp, kindLabel, positionFor, recentXp, totalXp } from './xp.js';

// ---------- Sequência diária ----------

/** Bônus de XP por marco de sequência. O ref leva o dia em que a sequência começou, então uma sequência nova pode ganhar de novo. */
const STREAK_BONUS: Record<number, number> = { 3: 20, 7: 50, 14: 80, 30: 200, 60: 300, 100: 500 };

async function checkinDays(userId: number): Promise<string[]> {
  const rows = await query<{ day: string }>('SELECT day FROM user_checkins WHERE user_id = ? ORDER BY day DESC LIMIT 800', [userId]);
  return rows.map((r) => r.day);
}

export async function streakInfo(userId: number, now = Date.now()) {
  return streakOf(await checkinDays(userId), dayKey(now));
}

/** Registra a presença de hoje. Só o primeiro do dia rende XP. */
export async function checkin(userId: number, now = Date.now()) {
  const today = dayKey(now);
  const res = await run('INSERT IGNORE INTO user_checkins (user_id, day) VALUES (?, ?)', [userId, today]);
  const first = res.affectedRows > 0;

  let gained = 0;
  const streak = await streakInfo(userId, now);
  if (first) {
    if (await awardXp(userId, 'checkin', today, XP.checkin)) gained += XP.checkin;
    const bonus = STREAK_BONUS[streak.current];
    if (bonus && (await awardXp(userId, 'sequencia', `${streak.current}@${streak.since}`, bonus))) {
      gained += bonus;
      await notifyUser(userId, 'xp', `${streak.current} dias seguidos! +${bonus} XP de bônus`, '/progresso').catch(() => {});
    }
  }
  return { first, gained, streak };
}

// ---------- Missões da semana ----------

export interface Source {
  from: string;
  user: string;
  time: string;
  where?: string;
  /** A coluna de tempo é uma data (DATE), não data e hora */
  dateOnly?: boolean;
  /** O que contar; por padrão, cada linha. Serve para não deixar repetição render duas vezes. */
  count?: string;
}

// SQL fixo do código: nenhum pedaço vem do usuário
export const SOURCES: Record<Metric, Source> = {
  dias: { from: 'user_checkins c', user: 'c.user_id', time: 'c.day', dateOnly: true },
  // Texto repetido não conta duas vezes, e post precisa ter conteúdo (texto de verdade ou mídia)
  posts: { from: 'posts t', user: 't.user_id', time: 't.created_at', where: "t.parent_id IS NULL AND (CHAR_LENGTH(TRIM(t.body)) >= 10 OR t.media <> '[]')", count: 'COUNT(DISTINCT t.body)' },
  respostas: { from: 'posts t JOIN posts o ON o.id = t.parent_id', user: 't.user_id', time: 't.created_at', where: 'o.user_id <> t.user_id AND CHAR_LENGTH(TRIM(t.body)) >= 5', count: 'COUNT(DISTINCT t.parent_id)' },
  // Contam a primeira vez (engagement_first) e só se a curtida/o follow ainda existe
  curtidas: {
    from: "engagement_first g JOIN posts o ON o.id = g.target_id JOIN post_likes l ON l.post_id = g.target_id AND l.user_id = g.user_id",
    user: 'g.user_id',
    time: 'g.first_at',
    where: "g.kind = 'like' AND o.user_id <> g.user_id",
  },
  seguir: {
    from: 'engagement_first g JOIN user_follows f ON f.follower_id = g.user_id AND f.followed_id = g.target_id',
    user: 'g.user_id',
    time: 'g.first_at',
    where: "g.kind = 'follow'",
  },
  foto: { from: 'user_photos ph', user: 'ph.user_id', time: 'ph.created_at' },
  evento: { from: 'event_signups e', user: 'e.user_id', time: 'e.created_at', where: "e.status <> 'rejected'" },
  voto: { from: 'poll_votes v', user: 'v.user_id', time: 'v.created_at' },
  convite: { from: 'invites i', user: 'i.inviter_id', time: 'i.rewarded_at' },
};

type Counts = Map<number, Partial<Record<Metric, number>>>;

/** Conta, por pessoa, o que cada missão da semana pede. Com userId, só dessa pessoa. */
export async function weekMetrics(week: Week, missions: Mission[], userId?: number): Promise<Counts> {
  const out: Counts = new Map();
  for (const m of missions) {
    const s = SOURCES[m.key];
    const [lo, hi] = s.dateOnly ? [week.key, addDays(week.key, 7)] : [week.start, week.end];
    const rows = await query<{ uid: number; n: number }>(
      `SELECT ${s.user} AS uid, ${s.count ?? 'COUNT(*)'} AS n FROM ${s.from}
       WHERE ${s.time} >= ? AND ${s.time} < ?${s.where ? ` AND ${s.where}` : ''}${userId ? ` AND ${s.user} = ?` : ''}
       GROUP BY ${s.user}`,
      userId ? [lo, hi, userId] : [lo, hi],
    );
    for (const r of rows) {
      const cur = out.get(r.uid) ?? {};
      cur[m.key] = Number(r.n);
      out.set(r.uid, cur);
    }
  }
  return out;
}

/** Dá o XP das missões que já foram cumpridas (e da semana perfeita). Devolve as contagens usadas. */
export async function settleMissions(userId?: number, now = Date.now()) {
  const week = weekOf(now);
  const missions = missionsFor(week.index);
  const counts = await weekMetrics(week, missions, userId);

  for (const [uid, c] of counts) {
    let done = 0;
    for (const m of missions) {
      if ((c[m.key] ?? 0) < m.goal) continue;
      done++;
      if (await awardXp(uid, 'missao', `${week.key}:${m.key}`, m.xp)) {
        await notifyUser(uid, 'mission', `Missão cumprida: ${m.label} (+${m.xp} XP)`, '/progresso').catch(() => {});
      }
    }
    if (done === missions.length && (await awardXp(uid, 'semana', week.key, WEEK_BONUS_XP))) {
      await notifyUser(uid, 'mission', `Semana perfeita! Todas as missões cumpridas (+${WEEK_BONUS_XP} XP)`, '/progresso').catch(() => {});
    }
  }
  return { week, missions, counts };
}

export async function missionsView(userId: number) {
  const { week, missions, counts } = await settleMissions(userId);
  const mine = counts.get(userId) ?? {};
  const list = missions.map((m) => {
    const have = mine[m.key] ?? 0;
    return { key: m.key, label: m.label, desc: m.desc, goal: m.goal, xp: m.xp, progress: Math.min(have, m.goal), done: have >= m.goal };
  });
  return {
    week: { key: week.key, endsAt: new Date(week.endMs).toISOString() },
    missions: list,
    bonus: { xp: WEEK_BONUS_XP, done: list.every((m) => m.done) },
  };
}

// ---------- Convites ----------

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_PATTERN = /^[A-Z2-9]{8}$/;

function newCode() {
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export async function inviteCodeOf(userId: number): Promise<string> {
  const have = await queryOne<{ code: string }>('SELECT code FROM invite_codes WHERE user_id = ?', [userId]);
  if (have) return have.code;
  for (let i = 0; i < 6; i++) {
    const code = newCode();
    const res = await run('INSERT IGNORE INTO invite_codes (user_id, code) VALUES (?, ?)', [userId, code]);
    if (res.affectedRows > 0) return code;
    const raced = await queryOne<{ code: string }>('SELECT code FROM invite_codes WHERE user_id = ?', [userId]);
    if (raced) return raced.code;
  }
  throw new Error('Não foi possível gerar o código de convite');
}

/** Quem convidou, para a página do convite. Null se o código não existe. */
export const inviterByCode = (code: string) =>
  queryOne<{ username: string; display_name: string; avatar_url: string }>(
    `SELECT u.username, p.display_name, p.avatar_url FROM invite_codes c
     JOIN users u ON u.id = c.user_id JOIN user_profiles p ON p.user_id = u.id
     WHERE c.code = ? AND ${WHITELISTED_SQL}`,
    [code],
  );

/** Liga uma conta recém-criada a quem convidou. Ignora código inválido, autoconvite e conta que já tem convite. */
export async function attachInvite(inviteeId: number, code: string): Promise<boolean> {
  if (!CODE_PATTERN.test(code)) return false;
  const inviter = await queryOne<{ user_id: number }>('SELECT user_id FROM invite_codes WHERE code = ?', [code]);
  if (!inviter || inviter.user_id === inviteeId) return false;
  const res = await run('INSERT IGNORE INTO invites (invitee_id, inviter_id) VALUES (?, ?)', [inviteeId, inviter.user_id]);
  return res.affectedRows > 0;
}

/** Quando o convidado é aprovado na whitelist, os dois ganham XP. */
export async function rewardInvites(): Promise<number> {
  const rows = await query<{ invitee_id: number; inviter_id: number }>(
    `SELECT i.invitee_id, i.inviter_id FROM invites i JOIN users u ON u.id = i.invitee_id
     WHERE i.rewarded_at IS NULL AND ${WHITELISTED_SQL}`,
  );
  let done = 0;
  for (const r of rows) {
    // O WHERE garante que duas varreduras ao mesmo tempo não paguem duas vezes
    const claimed = await run('UPDATE invites SET rewarded_at = UTC_TIMESTAMP() WHERE invitee_id = ? AND rewarded_at IS NULL', [r.invitee_id]);
    if (claimed.affectedRows === 0) continue;
    done++;
    await awardXp(r.inviter_id, 'convite', String(r.invitee_id), XP.conviteConvidante);
    await awardXp(r.invitee_id, 'boasvindas', 'convite', XP.conviteConvidado);
    await notifyUser(r.inviter_id, 'invite', `Seu convidado entrou na Avenue! +${XP.conviteConvidante} XP`, '/progresso', r.invitee_id).catch(() => {});
    await notifyUser(r.invitee_id, 'invite', `Bem-vindo! Você ganhou +${XP.conviteConvidado} XP por entrar com um convite`, '/progresso').catch(() => {});
  }
  return done;
}

export async function inviteSummary(userId: number) {
  const code = await inviteCodeOf(userId);
  const rows = await query<{ username: string; display_name: string; avatar_url: string; rewarded_at: string | null; created_at: string }>(
    `SELECT u.username, p.display_name, p.avatar_url, i.rewarded_at, i.created_at FROM invites i
     JOIN users u ON u.id = i.invitee_id JOIN user_profiles p ON p.user_id = i.invitee_id
     WHERE i.inviter_id = ? ORDER BY i.created_at DESC LIMIT 50`,
    [userId],
  );
  return {
    code,
    url: `${env.WEB_URL}/convite/${code}`,
    reward: { inviter: XP.conviteConvidante, invitee: XP.conviteConvidado },
    approved: rows.filter((r) => r.rewarded_at).length,
    invitees: rows.map((r) => ({
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      approved: Boolean(r.rewarded_at),
      joinedAt: `${r.created_at.replace(' ', 'T')}Z`,
    })),
  };
}

// ---------- Resumo de progresso ----------

export async function progressOf(userId: number) {
  const [xp, streak, recent] = await Promise.all([totalXp(userId), streakInfo(userId), recentXp(userId)]);
  return {
    xp,
    elo: eloFor(xp),
    position: await positionFor(xp),
    streak,
    recent: recent.map((r) => ({ label: kindLabel(r.kind), amount: r.amount, at: `${r.created_at.replace(' ', 'T')}Z` })),
  };
}
