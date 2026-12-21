/**
 * Elos da Avenue, no estilo do Valorant: nove patamares, cada um com 3 divisões (1 é a de entrada e 3 a mais alta, como no jogo),
 * menos o Radiante, que é o topo. O XP total da pessoa decide onde ela está.
 */
export interface Tier {
  key: string;
  label: string;
  /** XP em que o patamar começa */
  from: number;
  color: string;
}

export const TIERS: readonly Tier[] = [
  { key: 'ferro', label: 'Ferro', from: 0, color: '#7a7a80' },
  { key: 'bronze', label: 'Bronze', from: 300, color: '#b0763c' },
  { key: 'prata', label: 'Prata', from: 800, color: '#b9c2cc' },
  { key: 'ouro', label: 'Ouro', from: 1600, color: '#e8b82e' },
  { key: 'platina', label: 'Platina', from: 2800, color: '#38b6c4' },
  { key: 'diamante', label: 'Diamante', from: 4500, color: '#b184ff' },
  { key: 'ascendente', label: 'Ascendente', from: 7000, color: '#2fbf71' },
  { key: 'imortal', label: 'Imortal', from: 10500, color: '#e0405a' },
  { key: 'radiante', label: 'Radiante', from: 15000, color: '#ffe27a' },
];

export const DIVISIONS = 3;

export interface Elo {
  tier: string;
  label: string;
  color: string;
  /** 1 a 3 (3 é a mais alta); 0 no Radiante, que não tem divisões */
  division: number;
  /** "Ouro 2", "Radiante" */
  name: string;
  /** 0 (Ferro 1) até 24 (Radiante): sobe a cada divisão */
  index: number;
  xp: number;
  /** XP em que esta divisão começou */
  floor: number;
  /** XP em que a próxima começa; null no Radiante */
  ceil: number | null;
  /** 0 a 1 dentro da divisão (1 no Radiante) */
  progress: number;
  /** Pontos de 0 a 99 dentro da divisão, no jeito do RR do Valorant */
  points: number;
  /** Nome da próxima divisão; null no Radiante */
  next: string | null;
  /** Texto do balão ao passar o mouse (só em elos exclusivos) */
  tip?: string;
}

/** Elos exclusivos de contas específicas (id do Discord): ficam acima de todos os patamares */
const SPECIAL: Record<string, { name: string; color: string; tip: string }> = {
  '504882460106948619': {
    name: 'Namorado da Giih',
    color: '#ff4fa3',
    tip: 'Esse usuario atingiu o ranking máximo, ele é namorado da Giih',
  },
};

/** Troca o elo normal pelo exclusivo, se a conta tiver um. */
export function withSpecialElo(elo: Elo, discordId?: string | null): Elo {
  const s = discordId ? SPECIAL[discordId] : undefined;
  if (!s) return elo;
  return { ...elo, tier: 'namorado', label: s.name, color: s.color, division: 0, name: s.name, index: TIERS.length * DIVISIONS, floor: elo.xp, ceil: null, progress: 1, points: 99, next: null, tip: s.tip };
}

export function eloFor(totalXp: number): Elo {
  const xp = Math.max(0, Math.floor(totalXp));

  let t = 0;
  while (t + 1 < TIERS.length && xp >= TIERS[t + 1]!.from) t++;
  const tier = TIERS[t]!;
  const after = TIERS[t + 1];

  if (!after) {
    return { tier: tier.key, label: tier.label, color: tier.color, division: 0, name: tier.label, index: t * DIVISIONS, xp, floor: tier.from, ceil: null, progress: 1, points: 99, next: null };
  }

  // O patamar se divide em três faixas iguais; a primeira é a divisão 1
  const span = (after.from - tier.from) / DIVISIONS;
  const step = Math.min(DIVISIONS - 1, Math.floor((xp - tier.from) / span));
  const floor = Math.round(tier.from + step * span);
  const ceil = step === DIVISIONS - 1 ? after.from : Math.round(tier.from + (step + 1) * span);
  const division = step + 1;
  const progress = Math.min(1, (xp - floor) / (ceil - floor));

  const nextStep = step + 1;
  const next = nextStep < DIVISIONS ? `${tier.label} ${nextStep + 1}` : after.key === 'radiante' ? after.label : `${after.label} 1`;

  return {
    tier: tier.key,
    label: tier.label,
    color: tier.color,
    division,
    name: `${tier.label} ${division}`,
    index: t * DIVISIONS + step,
    xp,
    floor,
    ceil,
    progress,
    points: Math.min(99, Math.floor(progress * 100)),
    next,
  };
}
