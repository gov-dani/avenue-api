import { query, queryOne } from './db.js';
import { notifyUser } from './inbox.js';
import { CHAIN, CHAIN_BONUS, CHAIN_DAYS, EPICS, SEASONS, coopFor, coopTarget, coopText, type Quest, type Season } from './missions.js';
import { addDays, brtRange, dayKey, monthOf, weekOf } from './period.js';
import { countMetric, weekBounds, type Bounds } from './progress.js';
import { awardCoins } from './shop.js';
import { WHITELISTED_SQL } from './users.js';
import { awardXp } from './xp.js';

/**
 * Missões especiais, além das da semana e do dia:
 *  cadeia     passos em ordem para contas novas
 *  temporada  missões com tema e prazo
 *  épicas     metas grandes do mês, que pagam também em AV9coins
 *  coop       meta da comunidade inteira na semana
 * Tudo é contado nas mesmas tabelas das missões normais (SOURCES) e pago uma vez só (xp_log).
 */

export interface QuestItem {
  id: string;
  label: string;
  desc: string;
  goal: number;
  xp: number;
  coins: number;
  progress: number;
  done: boolean;
}

const DAY_MS = 86_400_000;
const LIFETIME: Bounds = { lo: '1970-01-01 00:00:00', hi: '2100-01-01 00:00:00', dlo: '1970-01-01', dhi: '2100-01-01' };

/** Dá XP (e AV9coins extras) uma vez só e avisa no sino. Devolve false se já tinha sido pago. */
async function pay(userId: number, kind: string, ref: string, xp: number, coins: number, text: string): Promise<boolean> {
  if (!(await awardXp(userId, kind, ref, xp))) return false;
  if (coins > 0) await awardCoins(userId, kind, ref, coins).catch(() => {});
  const extra = coins > 0 ? ` e +${coins} AV9coins` : '';
  await notifyUser(userId, 'mission', `${text} (+${xp} XP${extra})`, '/progresso').catch(() => {});
  return true;
}

type GroupCounts = Map<number, Map<string, number>>;

/** Conta cada missão do grupo dentro da janela. Com userId, só dessa pessoa. */
async function groupCounts(quests: Quest[], b: Bounds, userId?: number): Promise<GroupCounts> {
  const out: GroupCounts = new Map();
  for (const q of quests) {
    for (const [uid, n] of await countMetric(q.metric, b, userId)) {
      const mine = out.get(uid) ?? new Map<string, number>();
      mine.set(q.id, n);
      out.set(uid, mine);
    }
  }
  return out;
}

const itemOf = (q: Quest, have: number): QuestItem => ({
  id: q.id,
  label: q.label,
  desc: q.desc,
  goal: q.goal,
  xp: q.xp,
  coins: q.coins ?? 0,
  progress: Math.min(have, q.goal),
  done: have >= q.goal,
});

/** Paga o que o grupo já cumpriu. Devolve, por pessoa, as missões cumpridas. */
async function settleGroup(quests: Quest[], counts: GroupCounts, kind: string, prefix: string, text: string): Promise<Map<number, number>> {
  const doneBy = new Map<number, number>();
  for (const [uid, c] of counts) {
    let done = 0;
    for (const q of quests) {
      if ((c.get(q.id) ?? 0) < q.goal) continue;
      done++;
      await pay(uid, kind, `${prefix}:${q.id}`, q.xp, q.coins ?? 0, `${text}: ${q.label}`);
    }
    doneBy.set(uid, done);
  }
  return doneBy;
}

// ---------- Cadeia de boas-vindas ----------

export async function chainView(userId: number) {
  const who = await queryOne<{ age: number }>('SELECT DATEDIFF(UTC_TIMESTAMP(), created_at) AS age FROM users WHERE id = ?', [userId]);
  const paid = new Set((await query<{ ref: string }>("SELECT ref FROM xp_log WHERE user_id = ? AND kind = 'cadeia'", [userId])).map((r) => r.ref));
  // Só para contas novas; quem já começou a cadeia continua vendo até terminar
  if (!who || (Number(who.age) > CHAIN_DAYS && paid.size === 0)) return null;

  let open: boolean = true;
  const steps: (QuestItem & { locked: boolean })[] = [];
  for (const q of CHAIN) {
    const sticky = paid.has(q.id);
    // O passo só vale depois do anterior: não conta (nem paga) enquanto o de trás estiver aberto
    const have: number = open || sticky ? ((await countMetric(q.metric, LIFETIME, userId)).get(userId) ?? 0) : 0;
    const done: boolean = sticky || (open && have >= q.goal);
    if (done && !sticky) await pay(userId, 'cadeia', q.id, q.xp, q.coins ?? 0, `Passo cumprido: ${q.label}`);
    steps.push({ ...itemOf(q, done ? Math.max(have, q.goal) : have), done, locked: !open && !done });
    open = open && done;
  }
  const finished = steps.every((s) => s.done);
  if (finished) await pay(userId, 'cadeia', 'bonus', CHAIN_BONUS.xp, CHAIN_BONUS.coins, 'Boas-vindas completas');
  return { steps, bonus: { xp: CHAIN_BONUS.xp, coins: CHAIN_BONUS.coins, done: finished } };
}

// ---------- Temporada ----------

function seasonBounds(s: Season): Bounds {
  const r = brtRange(s.from, s.to);
  return { lo: r.start, hi: r.end, dlo: s.from, dhi: s.to };
}

/** Temporadas que valem agora, mais o dia seguinte ao fim, para não perder o que foi feito perto da virada */
const settleable = (today: string) => SEASONS.filter((s) => today >= s.from && today < addDays(s.to, 1));

async function settleSeason(s: Season, userId?: number) {
  const b = seasonBounds(s);
  const counts = await groupCounts(s.quests, b, userId);
  const doneBy = await settleGroup(s.quests, counts, 'temporada', s.key, 'Temporada');
  for (const [uid, done] of doneBy) {
    if (done === s.quests.length) await pay(uid, 'temporada', `${s.key}:bonus`, s.bonus.xp, s.bonus.coins, `${s.name} completa`);
  }
  return counts;
}

export async function seasonView(userId: number, now = Date.now()) {
  const today = dayKey(now);
  const season = SEASONS.find((s) => today >= s.from && today < s.to);
  if (!season) return null;
  const counts = await settleSeason(season, userId);
  const mine = counts.get(userId) ?? new Map<string, number>();
  const quests = season.quests.map((q) => itemOf(q, mine.get(q.id) ?? 0));
  return {
    key: season.key,
    name: season.name,
    blurb: season.blurb,
    endsAt: new Date(brtRange(season.from, season.to).end.replace(' ', 'T') + 'Z').toISOString(),
    quests,
    bonus: { xp: season.bonus.xp, coins: season.bonus.coins, done: quests.every((q) => q.done) },
  };
}

// ---------- Épicas do mês ----------

function monthBounds(now: number, back = 0) {
  const m = monthOf(now, back);
  return { month: m, bounds: { lo: m.start, hi: m.end, dlo: m.start.slice(0, 10), dhi: m.end.slice(0, 10) } satisfies Bounds };
}

async function settleEpics(now: number, userId?: number, back = 0) {
  const { month, bounds } = monthBounds(now, back);
  const counts = await groupCounts(EPICS, bounds, userId);
  await settleGroup(EPICS, counts, 'epica', month.key, 'Missão épica');
  return { month, counts };
}

export async function epicView(userId: number, now = Date.now()) {
  const { month, counts } = await settleEpics(now, userId);
  const mine = counts.get(userId) ?? new Map<string, number>();
  return {
    month: month.key,
    endsAt: new Date(month.end.replace(' ', 'T') + 'Z').toISOString(),
    quests: EPICS.map((q) => itemOf(q, mine.get(q.id) ?? 0)),
  };
}

// ---------- Meta da comunidade ----------

const coopCache = new Map<string, { at: number; counts: Map<number, number>; target: number }>();

/** Pessoas que entraram na Avenue nas duas semanas antes desta: a base para o tamanho da meta (fixa durante a semana) */
async function activeBefore(weekStartKey: string): Promise<number> {
  const row = await queryOne<{ n: number }>('SELECT COUNT(DISTINCT user_id) AS n FROM user_checkins WHERE day >= ? AND day < ?', [addDays(weekStartKey, -14), weekStartKey]);
  return Number(row?.n ?? 0);
}

/** Quanto cada pessoa já contribuiu na semana. Guarda por um minuto: a conta é sobre a comunidade inteira. */
async function coopCounts(weekStart: number, now: number) {
  const week = weekOf(weekStart);
  const goal = coopFor(week.index);
  const key = `${week.key}:${goal.id}`;
  const hit = coopCache.get(key);
  if (hit && now - hit.at < 60_000) return { week, goal, counts: hit.counts, target: hit.target };
  const [counts, active] = await Promise.all([countMetric(goal.metric, weekBounds(week)), activeBefore(week.key)]);
  const target = coopTarget(goal, active);
  coopCache.set(key, { at: now, counts, target });
  return { week, goal, counts, target };
}

async function settleCoop(now: number, userId?: number, weeksBack = 0) {
  const { week, goal, counts, target } = await coopCounts(now - weeksBack * 7 * DAY_MS, now);
  const total = [...counts.values()].reduce((s, n) => s + n, 0);
  if (total >= target) {
    for (const [uid, n] of counts) {
      if (n < 1 || (userId && uid !== userId)) continue;
      await pay(uid, 'coop', `${week.key}:${goal.id}`, goal.xp, 0, `Meta da comunidade batida: ${goal.label}`);
    }
  }
  return { week, goal, counts, total, target };
}

export async function coopView(userId: number, now = Date.now()) {
  const { week, goal, counts, total, target } = await settleCoop(now, userId);
  const mine = counts.get(userId) ?? 0;
  return {
    id: goal.id,
    label: goal.label,
    desc: coopText(goal, target),
    goal: target,
    xp: goal.xp,
    total: Math.min(total, target),
    mine,
    done: total >= target,
    endsAt: new Date(week.endMs).toISOString(),
  };
}

// ---------- Visão e varredura ----------

export async function questsView(userId: number, now = Date.now()) {
  const [chain, season, epic, coop] = await Promise.all([chainView(userId), seasonView(userId, now), epicView(userId, now), coopView(userId, now)]);
  return { chain, season, epic, coop };
}

/** Roda junto das outras varreduras: paga o que foi cumprido sem a pessoa precisar abrir a página. */
export async function sweepQuests(now = Date.now()) {
  const ids = await query<{ id: number }>(
    `SELECT u.id FROM users u WHERE ${WHITELISTED_SQL}
       AND (u.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${CHAIN_DAYS} DAY)
            OR EXISTS (SELECT 1 FROM xp_log x WHERE x.user_id = u.id AND x.kind = 'cadeia'))`,
  );
  for (const { id } of ids) await chainView(id).catch(() => {});
  for (const s of settleable(dayKey(now))) await settleSeason(s);
  await settleEpics(now, undefined, 1);
  await settleEpics(now);
  await settleCoop(now, undefined, 1);
  await settleCoop(now);
}
