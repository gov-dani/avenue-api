/** Missões da semana. Cada metric é contada de verdade nas tabelas do site, dentro da semana de Brasília. */
export type WeeklyMetric =
  | 'dias'
  | 'posts'
  | 'respostas'
  | 'curtidas'
  | 'seguir'
  | 'foto'
  | 'evento'
  | 'voto'
  | 'convite'
  | 'sequencia'
  | 'postmidia'
  | 'repercute'
  | 'coruja'
  | 'semresp'
  | 'retribuir'
  | 'mencao'
  | 'boasvindas'
  | 'convitefiel'
  | 'conquista'
  | 'loja';

/** 'perfil' só existe na cadeia de boas-vindas: não é uma contagem de período */
export type Metric = WeeklyMetric | 'perfil';

export interface Mission {
  key: Metric;
  label: string;
  desc: string;
  goal: number;
  xp: number;
}

const ALL: Record<WeeklyMetric, Mission> = {
  dias: { key: 'dias', label: 'Presença na semana', desc: 'Entre na Avenue em 5 dias diferentes', goal: 5, xp: 60 },
  posts: { key: 'posts', label: 'Voz do feed', desc: 'Publique 3 posts no feed', goal: 3, xp: 40 },
  respostas: { key: 'respostas', label: 'Puxa conversa', desc: 'Responda 5 posts de outras pessoas', goal: 5, xp: 30 },
  curtidas: { key: 'curtidas', label: 'Coração aberto', desc: 'Curta 10 posts', goal: 10, xp: 20 },
  seguir: { key: 'seguir', label: 'Rede crescendo', desc: 'Siga 3 pessoas novas', goal: 3, xp: 25 },
  foto: { key: 'foto', label: 'Clique da semana', desc: 'Adicione uma foto à sua galeria', goal: 1, xp: 30 },
  evento: { key: 'evento', label: 'Na arena', desc: 'Inscreva-se em um evento', goal: 1, xp: 40 },
  voto: { key: 'voto', label: 'Voz da comunidade', desc: 'Vote em uma votação aberta', goal: 1, xp: 15 },
  convite: { key: 'convite', label: 'Traga um amigo', desc: 'Um convidado seu ser aprovado na whitelist', goal: 1, xp: 80 },
  sequencia: { key: 'sequencia', label: 'Chama acesa', desc: 'Entre 4 dias seguidos', goal: 4, xp: 50 },
  postmidia: { key: 'postmidia', label: 'Em imagem', desc: 'Publique 2 posts com foto ou vídeo', goal: 2, xp: 30 },
  repercute: { key: 'repercute', label: 'Post que repercute', desc: 'Receba curtidas de 5 pessoas diferentes nos seus posts', goal: 5, xp: 40 },
  coruja: { key: 'coruja', label: 'Coruja da Avenue', desc: 'Publique um post entre 22h e 6h', goal: 1, xp: 20 },
  semresp: { key: 'semresp', label: 'Primeira resposta', desc: 'Seja a primeira pessoa a responder 2 posts', goal: 2, xp: 30 },
  retribuir: { key: 'retribuir', label: 'Retribuir', desc: 'Siga de volta 2 pessoas que já te seguiam', goal: 2, xp: 25 },
  mencao: { key: 'mencao', label: 'Chame alguém', desc: 'Marque outras pessoas com @ em 2 posts', goal: 2, xp: 20 },
  boasvindas: { key: 'boasvindas', label: 'Recepção', desc: 'Responda posts de 2 membros que chegaram há menos de uma semana', goal: 2, xp: 30 },
  convitefiel: { key: 'convitefiel', label: 'Convidado fiel', desc: 'Um convidado seu aprovado nesta semana e com 3 dias de presença', goal: 1, xp: 60 },
  conquista: { key: 'conquista', label: 'Colecionador', desc: 'Ganhe uma conquista nova', goal: 1, xp: 40 },
  loja: { key: 'loja', label: 'Visual novo', desc: 'Compre uma decoração na loja', goal: 1, xp: 20 },
};

/** A de presença é fixa; as outras quatro giram de semana em semana. */
export const ROTATING: WeeklyMetric[] = [
  'posts',
  'respostas',
  'curtidas',
  'seguir',
  'foto',
  'evento',
  'voto',
  'convite',
  'sequencia',
  'postmidia',
  'repercute',
  'coruja',
  'semresp',
  'retribuir',
  'mencao',
  'boasvindas',
  'convitefiel',
  'conquista',
  'loja',
];

export const WEEK_BONUS_XP = 100;

export function missionsFor(weekIndex: number): Mission[] {
  const start = ((weekIndex * 3) % ROTATING.length + ROTATING.length) % ROTATING.length;
  const picked = [0, 1, 2, 3].map((i) => ROTATING[(start + i) % ROTATING.length]!);
  return [ALL.dias, ...picked.map((k) => ALL[k])];
}

// ---------- Missões do dia ----------

/** Três por dia, tiradas de quatro que qualquer pessoa consegue fazer em um dia. Cada dia deixa uma de fora. */
const DAILY_POOL: Mission[] = [
  { key: 'posts', label: 'Solte uma ideia', desc: 'Publique um post no feed', goal: 1, xp: 10 },
  { key: 'respostas', label: 'Entre na conversa', desc: 'Responda 2 posts de outras pessoas', goal: 2, xp: 10 },
  { key: 'curtidas', label: 'Espalhe carinho', desc: 'Curta 3 posts', goal: 3, xp: 8 },
  { key: 'seguir', label: 'Conheça alguém', desc: 'Siga uma pessoa nova', goal: 1, xp: 8 },
];

export function dailyFor(dayIndex: number): Mission[] {
  const skip = ((dayIndex % DAILY_POOL.length) + DAILY_POOL.length) % DAILY_POOL.length;
  return DAILY_POOL.filter((_, i) => i !== skip);
}

/** O que o baú do dia pode dar (peso = chance relativa). Abrir exige as três missões do dia. */
export const CHEST_PRIZES = [
  { xp: 25, weight: 60 },
  { xp: 40, weight: 30 },
  { xp: 90, weight: 10 },
] as const;

export function rollChest(rand: number = Math.random()): number {
  const total = CHEST_PRIZES.reduce((s, p) => s + p.weight, 0);
  let acc = 0;
  for (const p of CHEST_PRIZES) {
    acc += p.weight;
    if (rand * total < acc) return p.xp;
  }
  return CHEST_PRIZES[0].xp;
}

// ---------- Missões especiais: cadeia, temporada, épicas do mês e da comunidade ----------

/** Uma missão com meta e prêmio. coins é um extra em AV9coins, além do XP (que já rende o mesmo tanto em coins). */
export interface Quest {
  /** Chave curta e única dentro do seu grupo; entra no ref do XP */
  id: string;
  metric: Metric;
  label: string;
  desc: string;
  goal: number;
  xp: number;
  coins?: number;
}

/** Cadeia de boas-vindas: cada passo só vale depois do anterior. Só para contas novas. */
export const CHAIN_DAYS = 30;
export const CHAIN_BONUS = { xp: 100, coins: 50 } as const;
export const CHAIN: Quest[] = [
  { id: 'perfil', metric: 'perfil', label: 'Cara de quem chegou', desc: 'Preencha a bio e o banner do seu perfil', goal: 1, xp: 20 },
  { id: 'post', metric: 'posts', label: 'Primeiras palavras', desc: 'Publique seu primeiro post no feed', goal: 1, xp: 20 },
  { id: 'resposta', metric: 'respostas', label: 'Primeira conversa', desc: 'Responda um post de outra pessoa', goal: 1, xp: 20 },
  { id: 'seguir', metric: 'seguir', label: 'Primeiros laços', desc: 'Siga 3 pessoas', goal: 3, xp: 25 },
  { id: 'foto', metric: 'foto', label: 'Primeira foto', desc: 'Adicione uma foto à sua galeria', goal: 1, xp: 25 },
  { id: 'evento', metric: 'evento', label: 'Primeiro evento', desc: 'Inscreva-se em um evento', goal: 1, xp: 30 },
];

/** Temporada: missões com prazo e tema. from é inclusivo e to exclusivo, dias de Brasília ("YYYY-MM-DD"). */
export interface Season {
  key: string;
  name: string;
  blurb: string;
  from: string;
  to: string;
  quests: Quest[];
  bonus: { xp: number; coins: number };
}

export const SEASONS: Season[] = [
  {
    key: 'natal26',
    name: 'Natal na Avenue',
    blurb: 'Missões de fim de ano, só até a virada.',
    from: '2026-12-18',
    to: '2027-01-03',
    quests: [
      { id: 'ceia', metric: 'dias', label: 'Ceia na Avenue', desc: 'Entre em 7 dias diferentes durante o Natal', goal: 7, xp: 60, coins: 20 },
      { id: 'cartao', metric: 'posts', label: 'Cartão de Natal', desc: 'Publique 3 posts', goal: 3, xp: 40, coins: 15 },
      { id: 'foto', metric: 'postmidia', label: 'Foto da noite', desc: 'Publique um post com foto ou vídeo', goal: 1, xp: 30, coins: 10 },
      { id: 'abraco', metric: 'curtidas', label: 'Abraço coletivo', desc: 'Curta 15 posts', goal: 15, xp: 30, coins: 10 },
      { id: 'amigo', metric: 'seguir', label: 'Amigo secreto', desc: 'Siga 3 pessoas novas', goal: 3, xp: 30, coins: 10 },
    ],
    bonus: { xp: 200, coins: 100 },
  },
];

/** Missões épicas: metas grandes, valem o mês inteiro e pagam também em AV9coins. */
export const EPICS: Quest[] = [
  { id: 'lenda', metric: 'posts', label: 'Lenda do feed', desc: 'Publique 25 posts no mês', goal: 25, xp: 150, coins: 50 },
  { id: 'pilar', metric: 'repercute', label: 'Pilar da comunidade', desc: 'Receba curtidas de 30 pessoas diferentes no mês', goal: 30, xp: 200, coins: 80 },
  { id: 'ferro', metric: 'dias', label: 'Presença de ferro', desc: 'Entre em 20 dias diferentes no mês', goal: 20, xp: 200, coins: 80 },
];

/**
 * Meta da comunidade: a Avenue inteira soma o total; quem contribuiu pelo menos uma vez ganha o prêmio. Gira por semana.
 * A meta acompanha o tamanho da comunidade: perActive por pessoa ativa nas duas semanas anteriores, nunca abaixo de min.
 */
export interface CoopGoal {
  id: string;
  metric: WeeklyMetric;
  label: string;
  /** "A comunidade {verb} {meta} {noun}" */
  verb: string;
  noun: string;
  perActive: number;
  min: number;
  xp: number;
}

export const COOP: CoopGoal[] = [
  { id: 'posts', metric: 'posts', label: 'Feed em movimento', verb: 'publica', noun: 'posts', perActive: 2, min: 20, xp: 30 },
  { id: 'curtidas', metric: 'curtidas', label: 'Chuva de corações', verb: 'dá', noun: 'curtidas', perActive: 6, min: 60, xp: 30 },
  { id: 'respostas', metric: 'respostas', label: 'Papo animado', verb: 'troca', noun: 'respostas', perActive: 2, min: 15, xp: 30 },
  { id: 'seguir', metric: 'seguir', label: 'Rede unida', verb: 'forma', noun: 'novos laços', perActive: 1.5, min: 15, xp: 30 },
  { id: 'foto', metric: 'foto', label: 'Galeria cheia', verb: 'adiciona', noun: 'fotos', perActive: 0.5, min: 5, xp: 30 },
];

/** Meta da semana para esta quantidade de pessoas ativas, arredondada de 5 em 5 */
export const coopTarget = (g: CoopGoal, active: number): number => Math.max(g.min, Math.ceil((g.perActive * Math.max(0, active)) / 5) * 5);

export const coopText = (g: CoopGoal, target: number) => `A comunidade ${g.verb} ${target} ${g.noun}`;

export const coopFor = (weekIndex: number): CoopGoal => COOP[((weekIndex % COOP.length) + COOP.length) % COOP.length]!;

/** A temporada que vale neste dia de Brasília ("YYYY-MM-DD"), se houver */
export const activeSeason = (dayKey: string): Season | undefined => SEASONS.find((s) => dayKey >= s.from && dayKey < s.to);
