import type { Badge } from './badges.js';

export interface Stats {
  views: number;
  /** Dias desde o cadastro */
  ageDays: number;
  posts: number;
  followers: number;
  likesReceived: number;
  photos: number;
  events: number;
  /** Maior sequência de dias seguidos */
  streak: number;
  /** Convidados que já foram aprovados */
  invites: number;
}

interface Rule {
  key: string;
  label: string;
  desc: string;
  color: string;
  icon: string;
  earned: (s: Stats) => boolean;
}

/** As conquistas valem para sempre: depois de ganhas ficam guardadas, mesmo que o número caia. */
export const ACHIEVEMENTS: Rule[] = [
  { key: 'visitas-500', label: 'Perfil famoso', desc: '500 visualizações no perfil', color: '#ff8a3d', icon: 'flame', earned: (s) => s.views >= 500 },
  { key: 'visitas-1000', label: 'Perfil lendário', desc: '1.000 visualizações no perfil', color: '#ff5a3d', icon: 'rocket', earned: (s) => s.views >= 1000 },
  { key: 'um-ano', label: 'Um ano de casa', desc: 'Está na Avenue há mais de um ano', color: '#8ab4ff', icon: 'moon', earned: (s) => s.ageDays >= 365 },
  { key: 'evento-1', label: 'Primeiro evento', desc: 'Se inscreveu no primeiro evento', color: '#3ecf8e', icon: 'bolt', earned: (s) => s.events >= 1 },
  { key: 'evento-5', label: 'Rato de evento', desc: 'Participou de 5 eventos', color: '#2ee6c5', icon: 'trophy', earned: (s) => s.events >= 5 },
  { key: 'posts-10', label: 'Voz ativa', desc: 'Fez 10 posts no feed', color: '#a77bff', icon: 'music', earned: (s) => s.posts >= 10 },
  { key: 'seguidores-10', label: 'Rodeado de gente', desc: '10 seguidores no feed', color: '#ff4fa3', icon: 'heart', earned: (s) => s.followers >= 10 },
  { key: 'curtidas-50', label: 'Queridinho', desc: '50 curtidas nos posts', color: '#ffcf40', icon: 'star', earned: (s) => s.likesReceived >= 50 },
  { key: 'sequencia-7', label: 'Semana de fogo', desc: '7 dias seguidos na Avenue', color: '#ff7a3d', icon: 'flame', earned: (s) => s.streak >= 7 },
  { key: 'sequencia-30', label: 'Imparável', desc: '30 dias seguidos na Avenue', color: '#ff4d4d', icon: 'rocket', earned: (s) => s.streak >= 30 },
  { key: 'convites-3', label: 'Recrutador', desc: '3 amigos aprovados pelo seu convite', color: '#3ecf8e', icon: 'heart', earned: (s) => s.invites >= 3 },
  { key: 'convites-10', label: 'Embaixador', desc: '10 amigos aprovados pelo seu convite', color: '#ffcf40', icon: 'trophy', earned: (s) => s.invites >= 10 },
  { key: 'fotografo', label: 'Fotógrafo', desc: 'Montou uma galeria com 6 fotos', color: '#4fc3ff', icon: 'gem', earned: (s) => s.photos >= 6 },
];

export const ACHIEVEMENT_BY_KEY = new Map(ACHIEVEMENTS.map((a) => [a.key, a]));

export const earnedKeys = (s: Stats) => ACHIEVEMENTS.filter((a) => a.earned(s)).map((a) => a.key);

/** Vira badge de perfil. A chave leva "ach-" na frente para nunca bater com as outras. */
export function achievementBadges(keys: string[]): Badge[] {
  return keys.flatMap((k) => {
    const a = ACHIEVEMENT_BY_KEY.get(k);
    return a ? [{ key: `ach-${a.key}`, label: a.label, desc: a.desc, color: a.color, icon: a.icon }] : [];
  });
}
