import type { Client } from 'discord.js';
import type { FastifyBaseLogger } from 'fastify';
import { announce, startActivityNotices } from './activity-notices.js';
import type { Delivery } from './activity-notice-rules.js';
import { query, queryOne, run } from './db.js';
import { addDays, dayKey } from './period.js';
import { awardXp } from './xp.js';

/**
 * Atividade no servidor do Discord vira XP (e cada XP rende o mesmo tanto em AV9coins). O bot só conta (nunca lê o texto das mensagens):
 *  call      1 minuto por minuto em canal de voz (menos o canal de AFK)
 *  mensagem  1 por mensagem em canal de texto
 * A taxa é baixa de propósito: o Discord é um bônus, não a fonte principal de moedas.
 */
export const RATES = { voiceMinPerCoin: 10, messagesPerCoin: 5 } as const;

type Pending = Map<string, { voice: number; messages: number }>;
// Chave "dia|discordId": o dia vale o do momento do evento, mesmo que a gravação aconteça depois da meia-noite
let pending: Pending = new Map();

const bump = (id: string, field: 'voice' | 'messages', now = Date.now()) => {
  const key = `${dayKey(now)}|${id}`;
  const cur = pending.get(key) ?? { voice: 0, messages: 0 };
  cur[field]++;
  pending.set(key, cur);
};

/** Grava o que o bot contou desde a última vez e paga o que já completou uma unidade. */
export async function flushActivity(): Promise<void> {
  if (pending.size === 0) return;
  const batch = pending;
  pending = new Map();
  try {
    for (const [key, v] of batch) {
      const [day, id] = key.split('|') as [string, string];
      await run(
        `INSERT INTO discord_activity (discord_id, day, voice_min, messages) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE voice_min = voice_min + VALUES(voice_min), messages = messages + VALUES(messages)`,
        [id, day, v.voice, v.messages],
      );
    }
  } catch (err) {
    // O banco falhou: devolve o que não foi gravado para tentar de novo no próximo ciclo
    for (const [key, v] of batch) {
      const cur = pending.get(key) ?? { voice: 0, messages: 0 };
      pending.set(key, { voice: cur.voice + v.voice, messages: cur.messages + v.messages });
    }
    throw err;
  }
  await payActivity();
}

/** Converte em moedas o que já completou uma unidade e ainda não foi pago. Cada pagamento é reservado antes (nunca paga duas vezes). */
export async function payActivity(): Promise<number> {
  const rows = await query<{ discord_id: string; day: string; voice_min: number; messages: number; paid_voice: number; paid_msg: number; user_id: number }>(
    `SELECT a.discord_id, a.day, a.voice_min, a.messages, a.paid_voice, a.paid_msg, u.id AS user_id
     FROM discord_activity a JOIN users u ON u.discord_id = a.discord_id
     WHERE FLOOR(a.voice_min / ?) > a.paid_voice OR FLOOR(a.messages / ?) > a.paid_msg`,
    [RATES.voiceMinPerCoin, RATES.messagesPerCoin],
  );
  let paid = 0;
  const delivered: Delivery[] = [];
  const deliver = (r: { user_id: number; discord_id: string }, voice: number, messages: number) => {
    paid += voice + messages;
    delivered.push({ userId: r.user_id, discordId: r.discord_id, voice, messages });
  };
  for (const r of rows) {
    const day = String(r.day).slice(0, 10);
    const voiceUnits = Math.floor(r.voice_min / RATES.voiceMinPerCoin);
    const msgUnits = Math.floor(r.messages / RATES.messagesPerCoin);
    if (voiceUnits > r.paid_voice) {
      const claim = await run('UPDATE discord_activity SET paid_voice = ? WHERE discord_id = ? AND day = ? AND paid_voice = ?', [voiceUnits, r.discord_id, day, r.paid_voice]);
      if (claim.affectedRows > 0 && (await awardXp(r.user_id, 'discord', `${day}:v${voiceUnits}`, voiceUnits - r.paid_voice))) deliver(r, voiceUnits - r.paid_voice, 0);
    }
    if (msgUnits > r.paid_msg) {
      const claim = await run('UPDATE discord_activity SET paid_msg = ? WHERE discord_id = ? AND day = ? AND paid_msg = ?', [msgUnits, r.discord_id, day, r.paid_msg]);
      if (claim.affectedRows > 0 && (await awardXp(r.user_id, 'discord', `${day}:m${msgUnits}`, msgUnits - r.paid_msg))) deliver(r, 0, msgUnits - r.paid_msg);
    }
  }
  // O aviso não segura o pagamento: se o Discord estiver lento, as moedas já foram entregues
  void announce(delivered).catch(() => {});
  return paid;
}

/** Liga a contagem ao bot que já está no servidor. */
export function trackActivity(client: Client, guildIds: string[], log: FastifyBaseLogger) {
  const watched = new Set(guildIds);
  startActivityNotices(log);

  client.on('messageCreate', (m) => {
    if (m.author.bot || !m.guildId || !watched.has(m.guildId)) return;
    bump(m.author.id, 'messages');
  });

  // Uma vez por minuto: cada pessoa em canal de voz ganha um minuto
  setInterval(() => {
    for (const id of watched) {
      const guild = client.guilds.cache.get(id);
      if (!guild) continue;
      for (const channel of guild.channels.cache.values()) {
        if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
        for (const member of channel.members.values()) if (!member.user.bot) bump(member.id, 'voice');
      }
    }
  }, 60_000).unref();

  setInterval(() => void flushActivity().catch((err) => log.warn({ err }, 'não foi possível gravar a atividade do Discord')), 2 * 60_000).unref();
}

/** Resumo para a página de progresso: hoje, a semana e o total já pago em moedas. */
export async function activityView(userId: number, now = Date.now()) {
  const me = await queryOne<{ discord_id: string }>('SELECT discord_id FROM users WHERE id = ?', [userId]);
  const empty = { voiceMin: 0, messages: 0, coins: 0 };
  const rates = { voiceMinPerCoin: RATES.voiceMinPerCoin, messagesPerCoin: RATES.messagesPerCoin };
  if (!me) return { rates, today: empty, week: empty, total: 0 };

  const today = dayKey(now);
  const since = addDays(today, -6);
  const rows = await query<{ day: string; voice_min: number; messages: number }>(
    'SELECT day, voice_min, messages FROM discord_activity WHERE discord_id = ? AND day >= ?',
    [me.discord_id, since],
  );
  // Minutos e mensagens que ainda não foram gravadas também contam na tela
  for (const [key, v] of pending) {
    const [day, id] = key.split('|');
    if (id === me.discord_id && day! >= since) rows.push({ day: day!, voice_min: v.voice, messages: v.messages });
  }
  const sum = (list: typeof rows) => {
    const voiceMin = list.reduce((s, r) => s + Number(r.voice_min), 0);
    const messages = list.reduce((s, r) => s + Number(r.messages), 0);
    return { voiceMin, messages, coins: Math.floor(voiceMin / RATES.voiceMinPerCoin) + Math.floor(messages / RATES.messagesPerCoin) };
  };
  const total = await queryOne<{ s: number | null }>("SELECT SUM(amount) AS s FROM xp_log WHERE user_id = ? AND kind = 'discord'", [userId]);
  return {
    rates,
    today: sum(rows.filter((r) => String(r.day).slice(0, 10) === today)),
    week: sum(rows),
    total: Number(total?.s ?? 0),
  };
}
