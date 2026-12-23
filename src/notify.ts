import type { FastifyBaseLogger } from 'fastify';
import { env } from './env.js';

const API = 'https://discord.com/api/v10';
const GREEN = 0x22c55e;
const RED = 0xef4444;

export type DmResult = 'enviada' | 'falhou' | 'indisponivel';

export interface Embed {
  title: string;
  description: string;
  color: number;
  url?: string;
}

async function discord<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Discord ${path}: ${res.status} ${await res.text().catch(() => '')}`);
  return (await res.json()) as T;
}

/**
 * Manda uma DM pelo bot. Usa a API REST, então não depende do gateway estar conectado.
 * Falha (DM fechada, bot fora do servidor) nunca derruba a ação da gestão: só devolve o resultado.
 */
export async function sendDm(discordId: string, embed: Embed, log: FastifyBaseLogger): Promise<DmResult> {
  // Conta do atalho de desenvolvimento não existe no Discord
  if (!env.DISCORD_BOT_TOKEN || discordId.startsWith('dev:')) return 'indisponivel';
  try {
    const channel = await discord<{ id: string }>('/users/@me/channels', { recipient_id: discordId });
    await discord(`/channels/${channel.id}/messages`, { embeds: [{ ...embed, timestamp: new Date().toISOString() }] });
    return 'enviada';
  } catch (err) {
    log.warn(err, 'não foi possível enviar a DM');
    return 'falhou';
  }
}

/** Posta num canal do servidor (o bot precisa de Ver canal, Enviar mensagens e Inserir links). Nunca derruba quem chamou: só diz se saiu. */
export async function sendChannel(channelId: string, embed: Embed, log: FastifyBaseLogger): Promise<boolean> {
  if (!env.DISCORD_BOT_TOKEN) return false;
  try {
    await discord(`/channels/${encodeURIComponent(channelId)}/messages`, { embeds: [{ ...embed, timestamp: new Date().toISOString() }], allowed_mentions: { parse: [] } });
    return true;
  } catch (err) {
    log.warn(err, 'não foi possível postar no canal');
    return false;
  }
}
