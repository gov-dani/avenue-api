export interface EventRules {
  date: string;
  signupUntil?: string;
  signupUrl?: string;
  spots?: number;
}

/** Por que o evento não aceita inscrição agora, ou null se aceita. Datas no fuso do Brasil, como no site. */
export function signupProblem(e: EventRules, now = new Date()): string | null {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  if (e.date < today) return 'Esse evento já aconteceu';
  if (e.signupUntil && e.signupUntil < today) return 'As inscrições desse evento estão encerradas';
  if (e.signupUrl) return 'A inscrição desse evento é feita por um link externo';
  return null;
}
