import type { FastifyBaseLogger } from 'fastify';
import { BROWN, dmEmbed, logLine, merge, type Delivery } from './activity-notice-rules.js';
import { env } from './env.js';
import { sendChannel, sendDm } from './notify.js';
import { totalXp } from './xp.js';

/**
 * Avisos das entregas por atividade no Discord:
 *  canal de log  toda entrega, na hora (DISCORD_LOG_CHANNEL_ID)
 *  DM            resumo para a pessoa, no máximo uma a cada DM_EVERY_MS (quem conversa muito não leva uma DM a cada 2 minutos)
 */
export const DM_EVERY_MS = 10 * 60_000;
const LOG_LINES = 20;

const waiting = new Map<string, Delivery>();
const lastDm = new Map<string, number>();
let logger: FastifyBaseLogger | null = null;

async function postLog(list: Delivery[], log: FastifyBaseLogger) {
  const channel = env.DISCORD_LOG_CHANNEL_ID?.trim();
  if (!channel) return;
  for (let i = 0; i < list.length; i += LOG_LINES) {
    await sendChannel(channel, { title: 'Entrega por participação', description: list.slice(i, i + LOG_LINES).map(logLine).join('\n'), color: BROWN }, log);
  }
}

/** Manda as DMs de quem já pode receber outra. */
export async function flushDms(now = Date.now()): Promise<void> {
  if (!logger) return;
  for (const [id, d] of [...waiting]) {
    if (now - (lastDm.get(id) ?? 0) < DM_EVERY_MS) continue;
    // Tira da fila antes de enviar: duas chamadas juntas nunca mandam a mesma DM
    waiting.delete(id);
    lastDm.set(id, now);
    await sendDm(id, dmEmbed(d, await totalXp(d.userId)), logger);
  }
}

/** Recebe o que acabou de ser pago. Sem o bot ligado não faz nada. */
export async function announce(list: Delivery[]): Promise<void> {
  if (!logger || list.length === 0) return;
  const batch = merge(list);
  for (const d of merge([...batch, ...batch.flatMap((b) => waiting.get(b.discordId) ?? [])])) waiting.set(d.discordId, d);
  await postLog(batch, logger);
  await flushDms();
}

export function startActivityNotices(log: FastifyBaseLogger) {
  logger = log;
  setInterval(() => void flushDms().catch((err) => log.warn({ err }, 'não foi possível avisar a atividade do Discord')), 60_000).unref();
}
