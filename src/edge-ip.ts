import { isIP } from 'node:net';

/**
 * IP real do visitante quando a chamada vem do site (Vercel) pelo Caddy.
 *
 * O Caddy só repassa o cabeçalho X-Avenue-Client-IP quando o X-Avenue-Edge bate com o segredo; em qualquer outra
 * chamada ele apaga o cabeçalho. Mesmo assim a API só acredita nele se a conexão vier da própria máquina (o Caddy),
 * então quem acessar a porta da API de fora não consegue escolher o próprio IP.
 */
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

export const isLoopback = (addr: string | undefined) => Boolean(addr && LOOPBACK.test(addr));

export function edgeClientIp(header: string | string[] | undefined, remoteAddress: string | undefined): string | undefined {
  if (typeof header !== 'string' || !isLoopback(remoteAddress)) return undefined;
  const ip = header.trim();
  return isIP(ip) ? ip : undefined;
}
