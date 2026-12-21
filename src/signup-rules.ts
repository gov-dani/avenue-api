export interface EventRules {
  date: string;
  signupUntil?: string;
  signupUrl?: string;
  spots?: number;
  team?: boolean;
  teamSize?: number;
  fullTeams?: boolean;
}

/** Evento de time com sorteio: tem tamanho de time e a inscrição é pelo site. */
export const hasDraw = (e: EventRules) => Boolean(e.team && e.teamSize && e.teamSize >= 2 && !e.signupUrl);

/**
 * Último dia de inscrição de um evento com sorteio: o prazo do evento, mas no máximo a véspera,
 * para os times saírem antes do dia.
 */
export function lastSignupDay(e: EventRules): string {
  const eve = new Date(`${e.date}T12:00:00Z`);
  eve.setUTCDate(eve.getUTCDate() - 1);
  const day = eve.toISOString().slice(0, 10);
  return e.signupUntil && e.signupUntil < day ? e.signupUntil : day;
}

export const todayBR = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** Por que o evento não aceita inscrição agora, ou null se aceita. Datas no fuso do Brasil, como no site. */
export function signupProblem(e: EventRules, now = new Date()): string | null {
  const today = todayBR(now);
  if (e.date < today) return 'Esse evento já aconteceu';
  if (hasDraw(e) ? lastSignupDay(e) < today : e.signupUntil && e.signupUntil < today) return 'As inscrições desse evento estão encerradas';
  if (e.signupUrl) return 'A inscrição desse evento é feita por um link externo';
  return null;
}
