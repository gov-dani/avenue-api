/**
 * O bot anuncia no Discord quando um evento abre e quando os times saem (DISCORD_EVENTS_CHANNEL_ID).
 * Cada anúncio é reservado em bot_announcements antes de enviar: nunca sai duas vezes, nem depois de reiniciar.
 */
import type { FastifyBaseLogger } from 'fastify';
import { drawRef, eventEmbed, isOpen, teamsEmbed, type AnnouncedEvent } from './bot-rules.js';
import { query, run } from './db.js';
import type { Draw } from './draw-rules.js';
import { env } from './env.js';
import { sendChannel, type Embed } from './notify.js';
import { todayBR } from './signup-rules.js';

async function once(channel: string, ref: string, embed: Embed, log: FastifyBaseLogger) {
  const claim = await run('INSERT IGNORE INTO bot_announcements (ref) VALUES (?)', [ref]);
  if (claim.affectedRows === 0) return;
  // Não saiu (sem permissão, Discord fora do ar): solta a reserva para tentar no próximo ciclo
  if (!(await sendChannel(channel, embed, log))) await run('DELETE FROM bot_announcements WHERE ref = ?', [ref]);
}

export async function announceEvents(log: FastifyBaseLogger): Promise<void> {
  const channel = env.DISCORD_EVENTS_CHANNEL_ID.trim();
  if (!channel) return;
  const rows = await query<{ slug: string; data: string; draw: string | null }>(
    "SELECT c.slug, c.data, d.data AS draw FROM site_content c LEFT JOIN event_draws d ON d.event_slug = c.slug WHERE c.kind = 'event'",
  );
  const today = todayBR();
  for (const r of rows) {
    const e = JSON.parse(r.data) as AnnouncedEvent;
    if (e.date < today) continue;
    if (isOpen(e)) await once(channel, `evento:${r.slug}`, eventEmbed(r.slug, e), log);
    if (r.draw) {
      const draw = JSON.parse(r.draw) as Draw;
      await once(channel, drawRef(r.slug, draw), teamsEmbed(r.slug, e.title, draw), log);
    }
  }
}

export function startEventAnnouncements(log: FastifyBaseLogger) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await announceEvents(log);
    } catch (err) {
      log.warn({ err }, 'não foi possível anunciar os eventos');
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(() => void tick(), 60_000).unref();
}
