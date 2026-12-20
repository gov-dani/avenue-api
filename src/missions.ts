/** Missões da semana. Cada metric é contada de verdade nas tabelas do site, dentro da semana de Brasília. */
export type Metric = 'dias' | 'posts' | 'respostas' | 'curtidas' | 'seguir' | 'foto' | 'evento' | 'voto' | 'convite';

export interface Mission {
  key: Metric;
  label: string;
  desc: string;
  goal: number;
  xp: number;
}

const ALL: Record<Metric, Mission> = {
  dias: { key: 'dias', label: 'Presença na semana', desc: 'Entre na Avenue em 5 dias diferentes', goal: 5, xp: 60 },
  posts: { key: 'posts', label: 'Voz do feed', desc: 'Publique 3 posts no feed', goal: 3, xp: 40 },
  respostas: { key: 'respostas', label: 'Puxa conversa', desc: 'Responda 5 posts de outras pessoas', goal: 5, xp: 30 },
  curtidas: { key: 'curtidas', label: 'Coração aberto', desc: 'Curta 10 posts', goal: 10, xp: 20 },
  seguir: { key: 'seguir', label: 'Rede crescendo', desc: 'Siga 3 pessoas novas', goal: 3, xp: 25 },
  foto: { key: 'foto', label: 'Clique da semana', desc: 'Adicione uma foto à sua galeria', goal: 1, xp: 30 },
  evento: { key: 'evento', label: 'Na arena', desc: 'Inscreva-se em um evento', goal: 1, xp: 40 },
  voto: { key: 'voto', label: 'Voz da comunidade', desc: 'Vote em uma votação aberta', goal: 1, xp: 15 },
  convite: { key: 'convite', label: 'Traga um amigo', desc: 'Um convidado seu ser aprovado na whitelist', goal: 1, xp: 80 },
};

/** A de presença é fixa; as outras quatro giram de semana em semana. */
const ROTATING: Metric[] = ['posts', 'respostas', 'curtidas', 'seguir', 'foto', 'evento', 'voto', 'convite'];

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
