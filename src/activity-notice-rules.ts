import { eloFor, withSpecialElo } from './elo.js';
import { env } from './env.js';
import type { Embed } from './notify.js';

export const BROWN = 0x8b5e3c;

export interface Delivery {
  userId: number;
  discordId: string;
  voice: number;
  messages: number;
}

const nf = new Intl.NumberFormat('pt-BR');

const origin = (d: Delivery) => [d.voice ? `${nf.format(d.voice)} por call` : '', d.messages ? `${nf.format(d.messages)} por mensagens` : ''].filter(Boolean).join(' e ');

/** Soma as entregas da mesma pessoa. */
export function merge(list: Delivery[]): Delivery[] {
  const byId = new Map<string, Delivery>();
  for (const d of list) {
    const cur = byId.get(d.discordId);
    if (cur) {
      cur.voice += d.voice;
      cur.messages += d.messages;
    } else byId.set(d.discordId, { ...d });
  }
  return [...byId.values()];
}

export function dmEmbed(d: Delivery, total: number): Embed {
  const gained = d.voice + d.messages;
  const elo = eloFor(total);
  const up = elo.index > eloFor(total - gained).index;
  const name = withSpecialElo(elo, d.discordId).name;
  return {
    title: up ? `Você subiu para ${elo.name}!` : 'Você ganhou por participar',
    description: [`**+${nf.format(gained)} XP** e **+${nf.format(gained)} AV9coins** (${origin(d)}).`, `Total: ${nf.format(total)} XP, elo ${name}.`].join('\n'),
    color: BROWN,
    url: `${env.WEB_URL.replace(/\/$/, '')}/progresso`,
  };
}

export const logLine = (d: Delivery) => `<@${d.discordId}>: **+${nf.format(d.voice + d.messages)} XP** e **+${nf.format(d.voice + d.messages)} AV9coins** (${origin(d)})`;
