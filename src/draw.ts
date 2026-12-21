import type { FastifyBaseLogger } from 'fastify';
import { query, queryOne, transaction } from './db.js';
import { drawTeams, type Draw } from './draw-rules.js';
import { hasDraw, lastSignupDay, todayBR, type EventRules } from './signup-rules.js';

export const splitMembers = (s: string) => s.split('\n').filter(Boolean);

export async function getDraw(slug: string): Promise<Draw | null> {
  const row = await queryOne<{ data: string }>('SELECT data FROM event_draws WHERE event_slug = ?', [slug]);
  return row ? (JSON.parse(row.data) as Draw) : null;
}

/**
 * Sorteia os times de um evento. Sem `force` (o automático), só roda depois que as inscrições fecham,
 * antes de o evento passar, uma única vez e quando há gente para pelo menos um time.
 */
export async function runDraw(slug: string, force = false): Promise<Draw | { error: string }> {
  return transaction(async (tx) => {
    const select = async <T>(sql: string, params: unknown[]) => (await tx(sql, params)) as unknown as T[];
    // Trava o evento: nenhuma inscrição entra no meio do sorteio e dois sorteios não correm juntos
    const [event] = await select<{ data: string }>("SELECT data FROM site_content WHERE kind = 'event' AND slug = ? FOR UPDATE", [slug]);
    if (!event) return { error: 'Evento não encontrado' };
    const e = JSON.parse(event.data) as EventRules;
    if (!hasDraw(e)) return { error: 'Esse evento não tem sorteio de times' };
    if (!force) {
      const today = todayBR();
      if (lastSignupDay(e) >= today || e.date < today) return { error: 'Ainda não é hora do sorteio' };
      const [done] = await select<{ data: string }>('SELECT data FROM event_draws WHERE event_slug = ?', [slug]);
      if (done) return JSON.parse(done.data) as Draw;
    }
    const rows = await select<{ user_id: number; game_nick: string; team_name: string; members: string }>(
      "SELECT user_id, game_nick, team_name, members FROM event_signups WHERE event_slug = ? AND status <> 'rejected' ORDER BY id",
      [slug],
    );
    const draw = drawTeams(
      rows.map((r) => ({ userId: r.user_id, nick: r.game_nick, teamName: r.team_name, members: splitMembers(r.members) })),
      e.teamSize!,
    );
    if (draw.teams.length === 0) return { error: `Ainda não há gente para fechar um time de ${e.teamSize}` };
    await tx(
      'INSERT INTO event_draws (event_slug, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), drawn_at = CURRENT_TIMESTAMP',
      [slug, JSON.stringify(draw)],
    );
    return draw;
  });
}

/** Confere os eventos ao subir e a cada 5 minutos: inscrições fecharam, sorteia. */
export function startDraws(log: FastifyBaseLogger) {
  const tick = async () => {
    const rows = await query<{ slug: string; data: string }>(
      "SELECT c.slug, c.data FROM site_content c LEFT JOIN event_draws d ON d.event_slug = c.slug WHERE c.kind = 'event' AND d.event_slug IS NULL",
    );
    const today = todayBR();
    for (const r of rows) {
      const e = JSON.parse(r.data) as EventRules;
      if (hasDraw(e) && e.date >= today && lastSignupDay(e) < today) await runDraw(r.slug);
    }
  };
  const safe = () => void tick().catch((err) => log.warn({ err }, 'não foi possível sortear os times'));
  safe();
  setInterval(safe, 5 * 60_000).unref();
}
