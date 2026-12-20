import { query, queryOne } from './db.js';
import { notifyUser } from './inbox.js';
import { CHEST_PRIZES, dailyFor, rollChest, type Mission } from './missions.js';
import { dayOf, type Day } from './period.js';
import { SOURCES } from './progress.js';
import { awardXp } from './xp.js';

type Counts = Map<number, Record<string, number>>;

/** Conta, por pessoa, o que cada missão do dia pede, dentro do dia de Brasília. Com userId, só dessa pessoa. */
async function dayMetrics(day: Day, missions: Mission[], userId?: number): Promise<Counts> {
  const out: Counts = new Map();
  for (const m of missions) {
    const s = SOURCES[m.key];
    // SQL fixo do código (SOURCES): nenhum pedaço vem do usuário
    const rows = await query<{ uid: number; n: number }>(
      `SELECT ${s.user} AS uid, ${s.count ?? 'COUNT(*)'} AS n FROM ${s.from}
       WHERE ${s.time} >= ? AND ${s.time} < ?${s.where ? ` AND ${s.where}` : ''}${userId ? ` AND ${s.user} = ?` : ''}
       GROUP BY ${s.user}`,
      userId ? [day.start, day.end, userId] : [day.start, day.end],
    );
    for (const r of rows) {
      const cur = out.get(r.uid) ?? {};
      cur[m.key] = Number(r.n);
      out.set(r.uid, cur);
    }
  }
  return out;
}

/** Dá o XP das missões do dia já cumpridas. O ref leva o dia, então cada dia paga uma vez. */
export async function settleDaily(userId?: number, now = Date.now()) {
  const day = dayOf(now);
  const missions = dailyFor(day.index);
  const counts = await dayMetrics(day, missions, userId);
  for (const [uid, c] of counts) {
    for (const m of missions) {
      if ((c[m.key] ?? 0) < m.goal) continue;
      if (await awardXp(uid, 'missaodia', `${day.key}:${m.key}`, m.xp)) {
        await notifyUser(uid, 'mission', `Missão do dia cumprida: ${m.label} (+${m.xp} XP)`, '/progresso').catch(() => {});
      }
    }
  }
  return { day, missions, counts };
}

/** Varredura: o dia de agora e o de ontem, para não perder o que foi feito perto da meia-noite. */
export async function sweepDaily(now = Date.now()) {
  await settleDaily(undefined, now - 86_400_000);
  await settleDaily(undefined, now);
}

const chestAmount = async (userId: number, day: string) =>
  (await queryOne<{ amount: number }>("SELECT amount FROM xp_log WHERE user_id = ? AND kind = 'bau' AND ref = ?", [userId, day]))?.amount ?? null;

export async function dailyView(userId: number, now = Date.now()) {
  const { day, missions, counts } = await settleDaily(userId, now);
  const mine = counts.get(userId) ?? {};
  const list = missions.map((m) => {
    const have = mine[m.key] ?? 0;
    return { key: m.key, label: m.label, desc: m.desc, goal: m.goal, xp: m.xp, progress: Math.min(have, m.goal), done: have >= m.goal };
  });
  const opened = await chestAmount(userId, day.key);
  const allDone = list.every((m) => m.done);
  return {
    day: { key: day.key, endsAt: new Date(day.endMs).toISOString() },
    missions: list,
    chest: {
      state: opened !== null ? ('opened' as const) : allDone ? ('ready' as const) : ('locked' as const),
      reward: opened,
      prizes: CHEST_PRIZES.map((p) => p.xp),
    },
  };
}

/** Abre o baú do dia: só com as três missões cumpridas, uma vez por dia. */
export async function openChest(userId: number, now = Date.now()): Promise<{ ok: true; amount: number; already: boolean } | { ok: false; error: string }> {
  const view = await dailyView(userId, now);
  if (view.chest.state === 'opened') return { ok: true, amount: view.chest.reward ?? 0, already: true };
  if (view.chest.state !== 'ready') return { ok: false, error: 'Cumpra as três missões do dia para abrir o baú' };
  const rolled = rollChest();
  if (await awardXp(userId, 'bau', view.day.key, rolled)) return { ok: true, amount: rolled, already: false };
  // Duas aberturas ao mesmo tempo: vale a primeira
  return { ok: true, amount: (await chestAmount(userId, view.day.key)) ?? rolled, already: true };
}
