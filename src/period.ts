/** Dia e semana contam no horário de Brasília (UTC-3), que é o da comunidade. */
const BRT_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** "YYYY-MM-DD" do dia de Brasília que contém este instante */
export const dayKey = (now: number = Date.now()) => ymd(new Date(now - BRT_MS));

/** Dia anterior de uma chave "YYYY-MM-DD" */
export const prevDay = (key: string) => ymd(new Date(Date.parse(`${key}T00:00:00Z`) - DAY_MS));

/** Soma dias a uma chave "YYYY-MM-DD" */
export const addDays = (key: string, days: number) => ymd(new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS));

export interface Week {
  /** Segunda-feira, "YYYY-MM-DD" */
  key: string;
  /** Início (inclusive) e fim (exclusivo) como "YYYY-MM-DD HH:MM:SS" em UTC, o formato do banco */
  start: string;
  end: string;
  /** Mesmos limites em milissegundos */
  startMs: number;
  endMs: number;
  /** Quantas semanas desde 1970, para girar as missões */
  index: number;
}

export const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

/** Parse de "YYYY-MM-DD HH:MM:SS" (UTC) para milissegundos */
export const fromSql = (s: string) => Date.parse(`${s.replace(' ', 'T')}Z`);

/** A semana (segunda a domingo, em Brasília) que contém este instante */
export function weekOf(now: number = Date.now()): Week {
  const local = new Date(now - BRT_MS);
  const back = (local.getUTCDay() + 6) % 7; // segunda = 0
  const key = ymd(new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - back)));
  const startMs = Date.parse(`${key}T00:00:00Z`) + BRT_MS;
  const endMs = startMs + 7 * DAY_MS;
  return { key, start: sqlTime(startMs), end: sqlTime(endMs), startMs, endMs, index: Math.floor(startMs / (7 * DAY_MS)) };
}

/** Semana a partir da chave da segunda-feira */
export const weekFromKey = (key: string) => weekOf(Date.parse(`${key}T00:00:00Z`) + BRT_MS + 12 * 3_600_000);

export interface Month {
  /** "YYYY-MM" */
  key: string;
  start: string;
  end: string;
}

/** O mês (em Brasília) que contém este instante, ou o anterior a ele com back = 1 */
export function monthOf(now: number = Date.now(), back = 0): Month {
  const local = new Date(now - BRT_MS);
  const first = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back, 1);
  const next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back + 1, 1);
  const d = new Date(first);
  return { key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`, start: sqlTime(first + BRT_MS), end: sqlTime(next + BRT_MS) };
}

/**
 * Sequência de dias seguidos. `days` são os dias com check-in ("YYYY-MM-DD"), em qualquer ordem.
 * A sequência atual continua viva se o último dia foi hoje ou ontem (a pessoa ainda tem o dia de hoje para entrar).
 */
export function streakOf(days: string[], today: string) {
  const set = new Set(days);
  const sorted = [...set].sort();

  let best = 0;
  let run = 0;
  let prev = '';
  for (const d of sorted) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }

  let cursor = set.has(today) ? today : prevDay(today);
  let current = 0;
  let since = '';
  while (set.has(cursor)) {
    current++;
    since = cursor;
    cursor = prevDay(cursor);
  }
  return { current, best, since, checkedToday: set.has(today) };
}

export interface Day {
  /** "YYYY-MM-DD" em Brasília */
  key: string;
  /** Início (inclusive) e fim (exclusivo) como "YYYY-MM-DD HH:MM:SS" em UTC */
  start: string;
  end: string;
  endMs: number;
  /** Quantos dias desde 1970, para girar as missões */
  index: number;
}

/** O dia (meia-noite a meia-noite em Brasília) que contém este instante */
export function dayOf(now: number = Date.now()): Day {
  const key = dayKey(now);
  const startMs = Date.parse(`${key}T00:00:00Z`) + BRT_MS;
  return { key, start: sqlTime(startMs), end: sqlTime(startMs + DAY_MS), endMs: startMs + DAY_MS, index: Math.floor(startMs / DAY_MS) };
}

/** Início (inclusivo) e fim (exclusivo) de um intervalo de dias de Brasília, como "YYYY-MM-DD HH:MM:SS" em UTC */
export const brtRange = (fromKey: string, toKey: string) => ({
  start: sqlTime(Date.parse(`${fromKey}T00:00:00Z`) + BRT_MS),
  end: sqlTime(Date.parse(`${toKey}T00:00:00Z`) + BRT_MS),
});
