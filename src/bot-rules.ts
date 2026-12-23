/**
 * Textos dos comandos e anúncios do bot. Só monta o que vai aparecer no Discord: nada aqui lê o banco ou a rede.
 */
import { createHash } from 'node:crypto';
import { BROWN } from './activity-notice-rules.js';
import type { Draw } from './draw-rules.js';
import type { Elo } from './elo.js';
import { env } from './env.js';
import type { Embed } from './notify.js';
import { hasDraw, lastSignupDay, signupProblem, todayBR, type EventRules } from './signup-rules.js';

const nf = new Intl.NumberFormat('pt-BR');
export const siteUrl = (path: string) => `${env.WEB_URL.replace(/\/$/, '')}${path}`;

/** Nomes e textos escritos por pessoas não podem virar formatação, link ou menção no Discord. */
export const escapeMd = (s: string) => s.replace(/[\\*_~`|>#[\]()<@]/g, '\\$&');

/** Comandos registrados no servidor. type 6 = pessoa, type 3 = texto (tipos da API do Discord). */
export const COMMANDS = [
  {
    name: 'perfil',
    description: 'Mostra o elo, o XP e o link do perfil na Avenue',
    options: [{ type: 6, name: 'pessoa', description: 'De quem é o perfil (vazio = o seu)', required: false }],
  },
  {
    name: 'ranking',
    description: 'Os 10 com mais XP',
    options: [
      {
        type: 3,
        name: 'periodo',
        description: 'Geral (padrão) ou desta semana',
        required: false,
        choices: [
          { name: 'Geral', value: 'geral' },
          { name: 'Semana', value: 'semana' },
        ],
      },
    ],
  },
  { name: 'diario', description: 'Faz o check-in, mostra as missões do dia e abre o baú' },
];

export interface ProfileCard {
  name: string;
  /** null = a pessoa ainda não criou o link, então não há página para abrir */
  username: string | null;
  elo: Elo;
  xp: number;
  position: number;
  /** Só vem quando a pessoa está olhando o próprio perfil */
  coins?: number;
}

export function profileEmbed(p: ProfileCard): Embed {
  const e = p.elo;
  return {
    title: p.name,
    description: [
      `Elo: **${e.name}**`,
      e.next ? `${e.points}/100 para ${e.next}` : '',
      `XP: **${nf.format(p.xp)}**`,
      p.xp > 0 ? `Posição no ranking: **${nf.format(p.position)}º**` : '',
      p.coins === undefined ? '' : `AV9coins: **${nf.format(p.coins)}**`,
    ].filter(Boolean).join('\n'),
    color: parseInt(e.color.slice(1), 16),
    ...(p.username ? { url: siteUrl(`/${p.username}`) } : {}),
  };
}

export interface RankRow {
  name: string;
  username: string;
  xp: number;
}

export function rankingEmbed(rows: RankRow[], week: boolean): Embed {
  const lines = rows.map((r, i) => `**${i + 1}º** [${escapeMd(r.name)}](${siteUrl(`/${r.username}`)}): ${nf.format(r.xp)} XP`);
  return {
    title: week ? 'Ranking da semana' : 'Ranking geral',
    description: lines.join('\n') || (week ? 'Ninguém ganhou XP nesta semana ainda.' : 'O ranking ainda está vazio.'),
    color: BROWN,
    url: siteUrl('/ranking'),
  };
}

export interface DailySummary {
  /** XP que o check-in rendeu agora; 0 = já tinha entrado hoje */
  checkinXp: number;
  streak: number;
  missions: { label: string; progress: number; goal: number; xp: number; done: boolean }[];
  chest: { state: 'locked' | 'ready' | 'opened'; reward: number | null };
  /** O baú foi aberto neste comando */
  openedNow: boolean;
}

export function dailyEmbed(d: DailySummary): Embed {
  const checkin = d.checkinXp > 0 ? `Check-in feito: **+${nf.format(d.checkinXp)} XP**` : 'Seu check-in de hoje já estava feito';
  const chest =
    d.chest.state === 'opened'
      ? `${d.openedNow ? 'Você abriu o baú do dia' : 'Baú de hoje já aberto'}: **+${nf.format(d.chest.reward ?? 0)} XP**`
      : 'Baú trancado: cumpra as três missões e use /diario de novo';
  return {
    title: 'Seu dia na Avenue',
    description: [
      checkin,
      `Sequência: **${nf.format(d.streak)} ${d.streak === 1 ? 'dia' : 'dias'}**`,
      '',
      '**Missões do dia**',
      ...d.missions.map((m) => `${m.done ? 'Feita' : `${m.progress}/${m.goal}`}: ${m.label} (+${m.xp} XP)`),
      '',
      chest,
    ].join('\n'),
    color: BROWN,
    url: siteUrl('/progresso'),
  };
}

export interface AnnouncedEvent extends EventRules {
  title: string;
  time: string;
  where: string;
  summary: string;
}

const brDate = (key: string) => key.split('-').reverse().join('/');

/** Evento que ainda vai acontecer e aceita inscrição (pelo site ou por link externo). */
export function isOpen(e: EventRules, now = new Date()): boolean {
  const today = todayBR(now);
  if (e.signupUrl) return e.date >= today && !(e.signupUntil && e.signupUntil < today);
  return signupProblem(e, now) === null;
}

export function eventEmbed(slug: string, e: AnnouncedEvent): Embed {
  const until = hasDraw(e) ? lastSignupDay(e) : e.signupUntil;
  return {
    title: `Evento aberto: ${e.title}`.slice(0, 256),
    description: [
      escapeMd(e.summary),
      '',
      `Quando: **${brDate(e.date)}**, ${escapeMd(e.time)}`,
      `Onde: ${escapeMd(e.where)}`,
      until ? `Inscrições até ${brDate(until)}` : '',
      '',
      `[Quero participar](${siteUrl(`/eventos/${slug}`)})`,
    ].filter((line, i) => line || i === 1 || i === 5).join('\n'),
    color: BROWN,
    url: siteUrl(`/eventos/${slug}`),
  };
}

/** Muda só quando as pessoas dos times mudam: renomear um time não anuncia o sorteio de novo. */
export function drawRef(slug: string, draw: Draw): string {
  const who = JSON.stringify([draw.teams.map((t) => t.players.map((p) => p.nick)), draw.reserves.map((p) => p.nick)]);
  return `times:${slug}:${createHash('sha256').update(who).digest('hex').slice(0, 16)}`;
}

export function teamsEmbed(slug: string, title: string, draw: Draw): Embed {
  const blocks = draw.teams.map((t) => `**${escapeMd(t.name)}**\n${t.players.map((p) => escapeMd(p.nick)).join(', ')}`);
  if (draw.reserves.length) blocks.push(`**Reservas**\n${draw.reserves.map((p) => escapeMd(p.nick)).join(', ')}`);
  // O Discord corta a descrição em 4096 caracteres: times inteiros que não couberem ficam no site
  let description = '';
  for (const block of blocks) {
    if (description.length + block.length > 3900) {
      description += `\n\n[Ver todos os times](${siteUrl(`/eventos/${slug}`)})`;
      break;
    }
    description += `${description ? '\n\n' : ''}${block}`;
  }
  return { title: `Times sorteados: ${title}`.slice(0, 256), description, color: BROWN, url: siteUrl(`/eventos/${slug}`) };
}
