import { randomBytes } from 'node:crypto';
import { query, queryOne, run } from './db.js';
import { env } from './env.js';
import { eloFor, withSpecialElo } from './elo.js';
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

/** Janela de tempo de uma contagem: datas e horas (UTC, formato do banco) e, para colunas DATE, as chaves de dia */
export interface Bounds {
  lo: string;
  hi: string;
  dlo: string;
  dhi: string;
}

export const weekBounds = (w: Week): Bounds => ({ lo: w.start, hi: w.end, dlo: w.key, dhi: addDays(w.key, 7) });

interface SqlSource {
  from: string;
  user: string;
  time: string;
  where?: string;
  /** A coluna de tempo é uma data (DATE), não data e hora */
  dateOnly?: boolean;
  /** O que contar; por padrão, cada linha. Serve para não deixar repetição render duas vezes. */
  count?: string;
}

/** Contagem que não cabe numa consulta simples (sequência, perfil): devolve o total por pessoa */
interface ComputedSource {
  compute: (b: Bounds, userId?: number) => Promise<Map<number, number>>;
}

export type Source = SqlSource | ComputedSource;

// Texto de post que vale: tem conteúdo de verdade (texto ou mídia)
const REAL_POST = "t.parent_id IS NULL AND (CHAR_LENGTH(TRIM(t.body)) >= 10 OR t.media <> '[]')";
// Hora de Brasília (UTC-3) de um instante gravado em UTC
const BRT_HOUR = 'HOUR(DATE_SUB(t.created_at, INTERVAL 3 HOUR))';

// SQL fixo do código: nenhum pedaço vem do usuário
export const SOURCES: Record<Metric, Source> = {
  dias: { from: 'user_checkins c', user: 'c.user_id', time: 'c.day', dateOnly: true },
  // Texto repetido não conta duas vezes, e post precisa ter conteúdo (texto de verdade ou mídia)
  posts: { from: 'posts t', user: 't.user_id', time: 't.created_at', where: REAL_POST, count: 'COUNT(DISTINCT t.body)' },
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

  // Dias seguidos dentro do período (a maior sequência que cabe nele)
  sequencia: {
    compute: async (b, userId) => {
      const rows = await query<{ uid: number; day: string }>(
        `SELECT user_id AS uid, day FROM user_checkins WHERE day >= ? AND day < ?${userId ? ' AND user_id = ?' : ''} ORDER BY user_id, day`,
        userId ? [b.dlo, b.dhi, userId] : [b.dlo, b.dhi],
      );
      const byUser = new Map<number, string[]>();
      for (const r of rows) {
        const list = byUser.get(r.uid) ?? [];
        list.push(String(r.day).slice(0, 10));
        byUser.set(r.uid, list);
      }
      return new Map([...byUser].map(([uid, days]) => [uid, streakOf(days, b.dhi).best]));
    },
  },
  // Post com foto ou vídeo; a mesma mídia repetida não conta duas vezes
  postmidia: { from: 'posts t', user: 't.user_id', time: 't.created_at', where: "t.parent_id IS NULL AND t.media <> '[]'", count: 'COUNT(DISTINCT t.media)' },
  // Curtidas de pessoas diferentes nos posts da pessoa (a própria curtida não conta)
  repercute: {
    from: 'post_likes l JOIN posts o ON o.id = l.post_id',
    user: 'o.user_id',
    time: 'l.created_at',
    where: 'l.user_id <> o.user_id',
    count: 'COUNT(DISTINCT l.user_id)',
  },
  coruja: {
    from: 'posts t',
    user: 't.user_id',
    time: 't.created_at',
    where: `${REAL_POST} AND (${BRT_HOUR} >= 22 OR ${BRT_HOUR} < 6)`,
    count: 'COUNT(DISTINCT t.body)',
  },
  // Primeira resposta de um post: ninguém tinha respondido antes
  semresp: {
    from: 'posts t JOIN posts o ON o.id = t.parent_id',
    user: 't.user_id',
    time: 't.created_at',
    where: 'o.parent_id IS NULL AND o.user_id <> t.user_id AND CHAR_LENGTH(TRIM(t.body)) >= 5 AND NOT EXISTS (SELECT 1 FROM posts x WHERE x.parent_id = t.parent_id AND x.id < t.id)',
    count: 'COUNT(DISTINCT t.parent_id)',
  },
  // Seguir de volta quem já te seguia (o follow de volta é o primeiro da pessoa e o outro lado é mais antigo)
  retribuir: {
    from: 'engagement_first g JOIN user_follows f ON f.follower_id = g.user_id AND f.followed_id = g.target_id JOIN user_follows b ON b.follower_id = g.target_id AND b.followed_id = g.user_id',
    user: 'g.user_id',
    time: 'g.first_at',
    where: "g.kind = 'follow' AND b.created_at <= g.first_at",
    count: 'COUNT(DISTINCT g.target_id)',
  },
  // Post que marca (@usuario) uma conta que existe e não é a própria
  mencao: {
    from: "posts t JOIN users m ON t.body LIKE CONCAT('%@', m.username, '%')",
    user: 't.user_id',
    time: 't.created_at',
    where: 'm.id <> t.user_id AND CHAR_LENGTH(TRIM(t.body)) >= 10',
    count: 'COUNT(DISTINCT t.body)',
  },
  // Responder alguém que entrou há menos de 7 dias (contado na data da resposta)
  boasvindas: {
    from: 'posts t JOIN posts o ON o.id = t.parent_id JOIN users nu ON nu.id = o.user_id',
    user: 't.user_id',
    time: 't.created_at',
    where: 'o.user_id <> t.user_id AND CHAR_LENGTH(TRIM(t.body)) >= 5 AND nu.created_at >= DATE_SUB(t.created_at, INTERVAL 7 DAY)',
    count: 'COUNT(DISTINCT o.user_id)',
  },
  convitefiel: {
    from: 'invites i',
    user: 'i.inviter_id',
    time: 'i.rewarded_at',
    where: '(SELECT COUNT(*) FROM user_checkins k WHERE k.user_id = i.invitee_id) >= 3',
  },
  conquista: { from: 'user_achievements a', user: 'a.user_id', time: 'a.earned_at' },
  loja: { from: 'user_decorations d', user: 'd.user_id', time: 'd.created_at' },

  // Só na cadeia de boas-vindas: perfil preenchido (bio e banner). Não depende de período.
  perfil: {
    compute: async (_b, userId) => {
      const rows = await query<{ uid: number }>(
        `SELECT user_id AS uid FROM user_profiles WHERE bio <> '' AND banner_url <> ''${userId ? ' AND user_id = ?' : ''}`,
        userId ? [userId] : [],
      );
      return new Map(rows.map((r) => [r.uid, 1]));
    },
  },
};

type Counts = Map<number, Partial<Record<Metric, number>>>;

/** Conta uma métrica por pessoa dentro da janela. Com userId, só dessa pessoa. */
export async function countMetric(metric: Metric, b: Bounds, userId?: number): Promise<Map<number, number>> {
  const s = SOURCES[metric];
  if ('compute' in s) return s.compute(b, userId);
  const [lo, hi] = s.dateOnly ? [b.dlo, b.dhi] : [b.lo, b.hi];
  const rows = await query<{ uid: number; n: number }>(
    `SELECT ${s.user} AS uid, ${s.count ?? 'COUNT(*)'} AS n FROM ${s.from}
     WHERE ${s.time} >= ? AND ${s.time} < ?${s.where ? ` AND ${s.where}` : ''}${userId ? ` AND ${s.user} = ?` : ''}
     GROUP BY ${s.user}`,
    userId ? [lo, hi, userId] : [lo, hi],
  );
  return new Map(rows.map((r) => [r.uid, Number(r.n)]));
}

/** Conta, por pessoa, o que cada missão do período pede. Com userId, só dessa pessoa. */
export async function periodMetrics(b: Bounds, missions: { key: Metric }[], userId?: number): Promise<Counts> {
  const out: Counts = new Map();
  for (const m of missions) {
    for (const [uid, n] of await countMetric(m.key, b, userId)) {
      const cur = out.get(uid) ?? {};
      cur[m.key] = n;
      out.set(uid, cur);
    }
  }
  return out;
}

/** Conta, por pessoa, o que cada missão da semana pede. Com userId, só dessa pessoa. */
export const weekMetrics = (week: Week, missions: Mission[], userId?: number): Promise<Counts> => periodMetrics(weekBounds(week), missions, userId);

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

/** Dias que o convidado precisa manter o perfil antes de o convite contar para quem convidou. */
export const INVITE_MIN_DAYS = 7;

/**
 * O convite só conta quando o convidado: foi aprovado na whitelist, está há INVITE_MIN_DAYS dias com a conta
 * e completou o perfil (os mesmos passos do checklist do painel).
 */
const INVITE_STEPS_SQL = `
  (u.discord_id NOT LIKE 'dev:%') AS s_discord,
  (p.avatar_url <> '') AS s_avatar,
  (TRIM(p.bio) <> '') AS s_bio,
  (TRIM(p.discord) <> '') AS s_handle,
  EXISTS (SELECT 1 FROM user_links x WHERE x.user_id = u.id) AS s_links,
  EXISTS (SELECT 1 FROM user_games x WHERE x.user_id = u.id) AS s_games,
  EXISTS (SELECT 1 FROM user_gear x WHERE x.user_id = u.id) AS s_gear,
  (${WHITELISTED_SQL}) AS s_white`;

const INVITE_STEP_LABELS: [string, string][] = [
  ['s_white', 'Ser aprovado na whitelist'],
  ['s_discord', 'Vincular a conta do Discord'],
  ['s_avatar', 'Adicionar uma foto de perfil'],
  ['s_bio', 'Escrever a bio'],
  ['s_handle', 'Informar o Discord no perfil'],
  ['s_links', 'Adicionar um link'],
  ['s_games', 'Listar os jogos'],
  ['s_gear', 'Mostrar o setup'],
];

/** Quando o convidado cumpre as regras, os dois ganham XP. */
export async function rewardInvites(): Promise<number> {
  const rows = await query<{ invitee_id: number; inviter_id: number }>(
    `SELECT i.invitee_id, i.inviter_id FROM invites i
     JOIN users u ON u.id = i.invitee_id JOIN user_profiles p ON p.user_id = u.id
     WHERE i.rewarded_at IS NULL AND ${WHITELISTED_SQL}
       AND i.created_at <= UTC_TIMESTAMP() - INTERVAL ${INVITE_MIN_DAYS} DAY
       AND u.discord_id NOT LIKE 'dev:%' AND p.avatar_url <> '' AND TRIM(p.bio) <> '' AND TRIM(p.discord) <> ''
       AND EXISTS (SELECT 1 FROM user_links x WHERE x.user_id = u.id)
       AND EXISTS (SELECT 1 FROM user_games x WHERE x.user_id = u.id)
       AND EXISTS (SELECT 1 FROM user_gear x WHERE x.user_id = u.id)`,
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
  const rows = await query<Record<string, string | number | null>>(
    `SELECT u.username, p.display_name, p.avatar_url, i.rewarded_at, i.created_at,
       TIMESTAMPDIFF(SECOND, i.created_at, UTC_TIMESTAMP()) AS age_s, ${INVITE_STEPS_SQL}
     FROM invites i
     JOIN users u ON u.id = i.invitee_id JOIN user_profiles p ON p.user_id = i.invitee_id
     WHERE i.inviter_id = ? ORDER BY i.created_at DESC LIMIT 100`,
    [userId],
  );
  return {
    code,
    url: `${env.WEB_URL}/convite/${code}`,
    reward: { inviter: XP.conviteConvidante, invitee: XP.conviteConvidado },
    minDays: INVITE_MIN_DAYS,
    approved: rows.filter((r) => r.rewarded_at).length,
    invitees: rows.map((r) => {
      const missing = INVITE_STEP_LABELS.filter(([k]) => !Number(r[k])).map(([, label]) => label);
      const daysLeft = Math.max(0, Math.ceil(INVITE_MIN_DAYS - Number(r.age_s) / 86_400));
      return {
        username: String(r.username),
        displayName: String(r.display_name),
        avatarUrl: String(r.avatar_url),
        approved: Boolean(r.rewarded_at),
        joinedAt: `${String(r.created_at).replace(' ', 'T')}Z`,
        daysLeft,
        missing,
      };
    }),
  };
}

// ---------- Resumo de progresso ----------

export async function progressOf(userId: number) {
  const [xp, streak, recent, who] = await Promise.all([
    totalXp(userId),
    streakInfo(userId),
    recentXp(userId),
    queryOne<{ discord_id: string }>('SELECT discord_id FROM users WHERE id = ?', [userId]),
  ]);
  return {
    xp,
    elo: withSpecialElo(eloFor(xp), who?.discord_id),
    position: await positionFor(xp),
    streak,
    recent: recent.map((r) => ({ label: kindLabel(r.kind), amount: r.amount, at: `${r.created_at.replace(' ', 'T')}Z` })),
  };
}
