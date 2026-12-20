import { query, queryOne, run, transaction } from './db.js';
import { notifyUser } from './inbox.js';
import { addDays, fromSql, monthOf, sqlTime, weekFromKey, weekOf } from './period.js';
import { XP, awardXp, gainedBetween } from './xp.js';

export const MAX_OPTIONS = 8;

interface OptionRow {
  id: number;
  poll_id: number;
  label: string;
  user_id: number | null;
  event_slug: string | null;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  votes: number;
}

interface PollRow {
  id: number;
  kind: string;
  title: string;
  description: string;
  opens_at: string;
  closes_at: string;
}

const iso = (sql: string) => `${sql.replace(' ', 'T')}Z`;

/** Todas as votações abertas e as últimas encerradas, com a contagem de votos e o voto de quem está vendo. */
export async function listPolls(viewerId: number | null, now = Date.now()) {
  const nowSql = sqlTime(now);
  const rows = await query<PollRow>(
    `(SELECT id, kind, title, description, opens_at, closes_at FROM polls WHERE opens_at <= ? AND closes_at > ? ORDER BY closes_at)
     UNION ALL
     (SELECT id, kind, title, description, opens_at, closes_at FROM polls WHERE closes_at <= ? ORDER BY closes_at DESC LIMIT 6)`,
    [nowSql, nowSql, nowSql],
  );
  if (rows.length === 0) return { open: [], closed: [] };

  const ids = rows.map((r) => r.id);
  const [options, mine, voters] = await Promise.all([
    query<OptionRow>(
      `SELECT o.id, o.poll_id, o.label, o.user_id, o.event_slug, u.username, p.display_name, p.avatar_url, COUNT(v.user_id) AS votes
       FROM poll_options o
       LEFT JOIN poll_votes v ON v.option_id = o.id
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN user_profiles p ON p.user_id = o.user_id
       WHERE o.poll_id IN (?)
       GROUP BY o.id, o.poll_id, o.label, o.sort_order, o.user_id, o.event_slug, u.username, p.display_name, p.avatar_url
       ORDER BY o.poll_id, o.sort_order, o.id`,
      [ids],
    ),
    viewerId
      ? query<{ poll_id: number; option_id: number }>('SELECT poll_id, option_id FROM poll_votes WHERE user_id = ? AND poll_id IN (?)', [viewerId, ids])
      : Promise.resolve([]),
    query<{ poll_id: number; n: number }>('SELECT poll_id, COUNT(*) AS n FROM poll_votes WHERE poll_id IN (?) GROUP BY poll_id', [ids]),
  ]);

  const shape = (p: PollRow) => {
    const opts = options.filter((o) => o.poll_id === p.id);
    const total = Number(voters.find((v) => v.poll_id === p.id)?.n ?? 0);
    const myVote = mine.find((m) => m.poll_id === p.id)?.option_id ?? null;
    const closed = fromSql(p.closes_at) <= now;
    const top = Math.max(0, ...opts.map((o) => Number(o.votes)));
    return {
      id: p.id,
      kind: p.kind,
      title: p.title,
      description: p.description,
      opensAt: iso(p.opens_at),
      closesAt: iso(p.closes_at),
      closed,
      total,
      myVote,
      options: opts.map((o) => ({
        id: o.id,
        label: o.label,
        votes: Number(o.votes),
        username: o.username,
        displayName: o.display_name,
        avatarUrl: o.avatar_url,
        eventSlug: o.event_slug,
        winner: closed && top > 0 && Number(o.votes) === top,
      })),
    };
  };

  const shaped = rows.map(shape);
  return { open: shaped.filter((p) => !p.closed), closed: shaped.filter((p) => p.closed) };
}

export type VoteProblem = 'not_found' | 'closed' | 'bad_option' | 'self';

/** Registra (ou troca) o voto. Devolve o motivo se não puder. */
export async function castVote(userId: number, pollId: number, optionId: number, now = Date.now()): Promise<VoteProblem | null> {
  const poll = await queryOne<PollRow>('SELECT id, kind, title, description, opens_at, closes_at FROM polls WHERE id = ?', [pollId]);
  if (!poll) return 'not_found';
  if (fromSql(poll.opens_at) > now || fromSql(poll.closes_at) <= now) return 'closed';

  const option = await queryOne<{ id: number; user_id: number | null }>('SELECT id, user_id FROM poll_options WHERE id = ? AND poll_id = ?', [optionId, pollId]);
  if (!option) return 'bad_option';
  if (option.user_id === userId) return 'self';

  await run(
    `INSERT INTO poll_votes (poll_id, user_id, option_id) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE option_id = VALUES(option_id)`,
    [pollId, userId, optionId],
  );
  await awardXp(userId, 'voto', String(pollId), XP.voto);
  return null;
}

// ---------- Votação automática: Criador da semana ----------

/**
 * No começo de cada semana abre a votação "Criador da semana", com quem mais ganhou XP na semana anterior.
 * Só abre se houver ao menos duas pessoas para escolher.
 */
export async function ensureWeeklyPoll(now = Date.now()): Promise<boolean> {
  const week = weekOf(now);
  if (await queryOne('SELECT 1 FROM polls WHERE kind = ? AND period = ?', ['creator_week', week.key])) return false;

  const last = weekFromKey(addDays(week.key, -7));
  const top = await gainedBetween(last.start, last.end, 5);
  if (top.length < 2) return false;

  const profiles = await query<{ user_id: number; display_name: string }>('SELECT user_id, display_name FROM user_profiles WHERE user_id IN (?)', [top.map((t) => t.user_id)]);
  const name = new Map(profiles.map((p) => [p.user_id, p.display_name]));

  try {
    await transaction(async (tx) => {
      const { insertId } = await tx(
        'INSERT INTO polls (kind, period, title, description, opens_at, closes_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['creator_week', week.key, 'Criador da semana', 'Quem mais fez a Avenue acontecer na semana passada? Vote em quem merece o destaque.', week.start, week.end, 'automático'],
      );
      await tx('INSERT INTO poll_options (poll_id, sort_order, label, user_id) VALUES ?', [
        top.map((t, i) => [insertId, i, (name.get(t.user_id) ?? 'Membro').slice(0, 80), t.user_id]),
      ]);
    });
  } catch (err) {
    // Duas varreduras ao mesmo tempo: a outra já criou
    if ((err as { errno?: number }).errno === 1062) return false;
    throw err;
  }
  return true;
}

/** Encerra as votações que passaram do prazo. O vencedor do Criador da semana entra no Hall da Fama. */
export async function finalizePolls(now = Date.now()): Promise<number> {
  const due = await query<{ id: number; kind: string; period: string | null; closes_at: string }>(
    'SELECT id, kind, period, closes_at FROM polls WHERE finalized = 0 AND closes_at <= ?',
    [sqlTime(now)],
  );
  let done = 0;
  for (const p of due) {
    const claimed = await run('UPDATE polls SET finalized = 1 WHERE id = ? AND finalized = 0', [p.id]);
    if (claimed.affectedRows === 0) continue;
    done++;
    if (p.kind !== 'creator_week' || !p.period) continue;

    const win = await queryOne<{ user_id: number | null; label: string; votes: number }>(
      `SELECT o.user_id, o.label, COUNT(v.user_id) AS votes FROM poll_options o
       LEFT JOIN poll_votes v ON v.option_id = o.id WHERE o.poll_id = ?
       GROUP BY o.id, o.user_id, o.label, o.sort_order ORDER BY votes DESC, o.sort_order LIMIT 1`,
      [p.id],
    );
    if (!win?.user_id || Number(win.votes) === 0) continue;

    const votes = Number(win.votes);
    await run(
      `INSERT IGNORE INTO hall_of_fame (kind, period, user_id, winner_name, title, detail, happened_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['creator_week', p.period, win.user_id, win.label, 'Criador da semana', `${votes} ${votes === 1 ? 'voto' : 'votos'} na semana de ${p.period.split('-').reverse().slice(0, 2).join('/')}`, p.closes_at, 'automático'],
    );
    if (await awardXp(win.user_id, 'hall', `s:${p.period}`, XP.criadorSemana)) {
      await notifyUser(win.user_id, 'poll', `Você é o Criador da semana! +${XP.criadorSemana} XP e um lugar no Hall da Fama`, '/hall-da-fama').catch(() => {});
    }
  }
  return done;
}

/** No começo de cada mês, quem mais ganhou XP no mês anterior vira o Criador do mês. */
export async function ensureMonthlyHall(now = Date.now()): Promise<boolean> {
  const month = monthOf(now, 1);
  if (await queryOne('SELECT 1 FROM hall_of_fame WHERE kind = ? AND period = ?', ['creator_month', month.key])) return false;

  const [top] = await gainedBetween(month.start, month.end, 1);
  if (!top) return false;

  const who = await queryOne<{ display_name: string }>('SELECT display_name FROM user_profiles WHERE user_id = ?', [top.user_id]);
  const res = await run(
    'INSERT IGNORE INTO hall_of_fame (kind, period, user_id, winner_name, title, detail, happened_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ['creator_month', month.key, top.user_id, who?.display_name ?? '', 'Criador do mês', `${Number(top.s)} XP ganhos em ${month.key.split('-').reverse().join('/')}`, month.end, 'automático'],
  );
  if (res.affectedRows === 0) return false;
  if (await awardXp(top.user_id, 'hall', `m:${month.key}`, XP.criadorMes)) {
    await notifyUser(top.user_id, 'poll', `Você é o Criador do mês! +${XP.criadorMes} XP e um lugar no Hall da Fama`, '/hall-da-fama').catch(() => {});
  }
  return true;
}

// ---------- Hall da Fama ----------

export async function listHall() {
  const rows = await query<{
    id: number; kind: string; period: string | null; user_id: number | null; winner_name: string; title: string; detail: string; happened_at: string;
    username: string | null; display_name: string | null; avatar_url: string | null; name_style: string | null; name_font: string | null;
  }>(
    `SELECT h.id, h.kind, h.period, h.user_id, h.winner_name, h.title, h.detail, h.happened_at,
       u.username, p.display_name, p.avatar_url, p.name_style, p.name_font
     FROM hall_of_fame h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN user_profiles p ON p.user_id = h.user_id
     ORDER BY h.happened_at DESC, h.id DESC LIMIT 300`,
  );
  const entries = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    detail: r.detail,
    at: iso(r.happened_at),
    username: r.username,
    // Quem apagou a conta continua no hall pelo nome guardado
    name: r.display_name ?? r.winner_name,
    avatarUrl: r.avatar_url ?? '',
    nameStyle: r.name_style ?? '',
    nameFont: r.name_font ?? '',
  }));

  const tally = new Map<string, { username: string | null; name: string; avatarUrl: string; titles: number; nameStyle: string; nameFont: string }>();
  for (const e of entries) {
    const key = e.username ?? `n:${e.name}`;
    const cur = tally.get(key) ?? { username: e.username, name: e.name, avatarUrl: e.avatarUrl, titles: 0, nameStyle: e.nameStyle, nameFont: e.nameFont };
    cur.titles++;
    tally.set(key, cur);
  }
  const leaders = [...tally.values()].sort((a, b) => b.titles - a.titles || a.name.localeCompare(b.name)).slice(0, 5);
  return { entries, leaders };
}
