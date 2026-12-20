/**
 * Sessão revogada? A conta guarda uma "data de corte" (sessions_valid_after): qualquer login emitido antes dela
 * deixa de valer. É o que o "sair de todos os aparelhos" usa. O iat do token é em segundos.
 */
export function sessionRevoked(iat: number | undefined, validAfter: string | null | undefined): boolean {
  if (!validAfter) return false;
  const cutoff = Math.floor(Date.parse(`${validAfter.replace(' ', 'T')}Z`) / 1000);
  // Token sem iat é de antes deste controle: só vale se a conta nunca revogou nada
  return !iat || iat < cutoff;
}
