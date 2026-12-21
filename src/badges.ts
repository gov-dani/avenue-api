import { parseSvg } from './svg.js';
import { achievementBadges } from './achievement-rules.js';
import { query, run } from './db.js';
import type { UserRow } from './users.js';

export interface Badge {
  key: string;
  label: string;
  desc: string;
  /** Só nas badges criadas em /owner */
  color?: string;
  icon?: string;
  /** Ícone do allsvgicons.com, guardado no banco para o perfil não depender de site externo */
  svg?: IconSvg;
  /** Imagem em /public do site, para insígnias que não são ícones de uma cor só */
  image?: string;
}

export interface IconSvg {
  viewBox: string;
  body: string;
}

export type BadgeMode = 'manual' | 'signup' | 'everyone' | 'people';

export interface CustomBadge {
  key: string;
  label: string;
  desc: string;
  color: string;
  icon: string;
  svg?: IconSvg;
  /** manual: sem prazo · signup: quem criou conta até `until` · everyone: todos até `until` · people: `days` dias a quem receber */
  mode: BadgeMode;
  /** UTC, "YYYY-MM-DD HH:MM:SS" */
  until: string | null;
  days: number | null;
}

// Badges criadas em /owner ficam na memória para o computeBadges (síncrono) enxergar.
let custom = new Map<string, CustomBadge>();

function recleanSvg(stored: string): IconSvg | undefined {
  try {
    const { viewBox, body } = JSON.parse(stored) as IconSvg;
    return parseSvg(`<svg viewBox="${viewBox}">${body}</svg>`);
  } catch {
    return undefined;
  }
}

export async function loadCustomBadges() {
  const rows = await query<CustomBadge & { icon_svg: string | null }>(
    'SELECT badge_key AS `key`, label, description AS `desc`, color, icon, icon_svg, mode, `until`, days FROM badge_defs ORDER BY created_at',
  );
  custom = new Map(
    rows.map(({ icon_svg, ...r }) => {
      // Ícones gravados antes do sanitizador atual passam de novo por ele: o corpo vai direto para o HTML do site
      const svg = icon_svg ? recleanSvg(icon_svg) : undefined;
      return [r.key, svg ? { ...r, svg } : r];
    }),
  );
}

/**
 * Badge de evento: quem entrou até o prazo recebe sozinho. A badge é criada em /owner
 * (é achada pelo nome) e o prazo é 31/10/2026 23:59 em Brasília (UTC-3), já que created_at é UTC.
 */
const EVENT_BADGE = { label: 'Halloween 2026', until: '2026-11-01 02:59:59' };

const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/** Badges "quem criar conta até X": dadas sozinhas, para sempre, a quem se cadastrou até o prazo. */
async function grantSignupBadges() {
  for (const b of custom.values()) {
    if (b.mode !== 'signup' || !b.until) continue;
    await run('INSERT IGNORE INTO user_badges (user_id, badge) SELECT id, ? FROM users WHERE created_at <= ?', [b.key, b.until]);
  }
}

export async function grantEventBadge() {
  await grantSignupBadges();
  const badge = [...custom.values()].find((b) => b.label.trim().toLowerCase() === EVENT_BADGE.label.toLowerCase());
  if (!badge) return;
  await run(
    'INSERT IGNORE INTO user_badges (user_id, badge) SELECT id, ? FROM users WHERE created_at <= ?',
    [badge.key, EVENT_BADGE.until],
  );
}

export const customBadges = () => [...custom.values()];
export const isBuiltinGrant = (key: string) => Object.hasOwn(GRANTABLE, key);
export const isGrantable = (key: string) => isBuiltinGrant(key) || (custom.has(key) && custom.get(key)!.mode !== 'everyone');
/** Dias de duração de uma badge dada à mão (null = sem prazo). */
export const grantDays = (key: string) => (custom.get(key)?.mode === 'people' ? custom.get(key)!.days : null);
const activeForEveryone = () => [...custom.values()].filter((b) => b.mode === 'everyone' && b.until && b.until > nowSql());

/** Badges que a liderança concede à mão. As demais são calculadas do perfil. */
export const GRANTABLE: Record<string, Omit<Badge, 'key'>> = {
  creator: { label: 'Creator', desc: 'Creator oficial da Avenue' },
  girls: { label: 'Avenue Girls', desc: 'Faz parte das Avenue Girls' },
  parceiro: { label: 'Parceiro', desc: 'Parceiro oficial da Avenue' },
  vip: { label: 'VIP', desc: 'Destaque da comunidade' },
  campeao: { label: 'Campeão', desc: 'Venceu um campeonato pela Avenue' },
};

/** Badge exclusiva, atribuída pelo Discord ID e não pela liderança. */
const DEVELOPER_DISCORD_IDS = new Set(['504882460106948619', '523635929819250698']);

/** Cargo exibido ao público: o desenvolvedor não é o fundador, então aparece como liderança. */
export const publicRole = (u: UserRow): UserRow['role'] =>
  DEVELOPER_DISCORD_IDS.has(u.discord_id) && u.role === 'fundador' ? 'lider' : u.role;

/** Surpresa: estes Discord IDs ganham o perfil colorido e uma insígnia com imagem (Hello Kitty / Banguela). */
const KITTY_THEMES: Record<string, 'pink' | 'blue'> = {
  '1105505473563734106': 'pink',
  '504882460106948619': 'blue',
};
const THEME_IMAGE = { pink: '/hello-kitty.png', blue: '/toothless.png' } as const;

/** Cores de perfil que dá para escolher ('gold' é o dourado padrão). As classes ficam em web/app/globals.css. */
export const PROFILE_THEMES = ['gold', 'pink', 'blue', 'purple', 'green', 'red', 'orange', 'cyan'] as const;
export type ProfileTheme = (typeof PROFILE_THEMES)[number];

/** Podem mudar a cor do perfil sempre, sem depender de liberação: gestão e a dona do tema rosa. */
const THEME_ALWAYS_ALLOWED = new Set(['257980670310088705', '504882460106948619', '1105505473563734106']);

/** Liberado de fábrica (por Discord ID) ou por um owner em /owner. */
export const canPickTheme = (u: UserRow) => THEME_ALWAYS_ALLOWED.has(u.discord_id) || Boolean(u.theme_allowed);
export const isThemeLockedIn = (u: UserRow) => THEME_ALWAYS_ALLOWED.has(u.discord_id);

/** Cor aplicada ao perfil: a escolhida (se ainda tiver permissão), senão a surpresa fixa, senão o dourado. */
export const isValidTheme = (t: string) => (PROFILE_THEMES as readonly string[]).includes(t) || /^#[0-9a-f]{6}$/.test(t);

export const profileTheme = (u: UserRow): string => {
  if (canPickTheme(u) && isValidTheme(u.theme)) return u.theme;
  return KITTY_THEMES[u.discord_id] ?? '';
};

const ROLE_BADGE: Partial<Record<UserRow['role'], Badge>> = {
  fundador: { key: 'fundador', label: 'Fundador', desc: 'Criou a Avenue' },
  lider: { key: 'lider', label: 'Liderança', desc: 'Lidera a Avenue' },
  equipe: { key: 'equipe', label: 'Equipe', desc: 'Faz parte da equipe da Avenue' },
  membro: { key: 'membro', label: 'Membro', desc: 'Da família Avenue' },
};

const STREAM_HOSTS = /(^|\.)(twitch\.tv|kick\.com|youtube\.com|youtu\.be)$/i;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

const fmtDate = (sqlDate: string) => {
  const [y, m, d] = sqlDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

export const grantedKeys = (u: UserRow): string[] => u.badges.filter(isGrantable);

const keyList = (v: string | null | undefined) => (v ? v.split(',').filter(Boolean) : []);

/** Todas as badges da pessoa na ordem que ela escolheu (as novas entram no fim, na ordem de sempre), com a marca de oculta. */
export function orderedBadges(u: UserRow): (Badge & { hidden: boolean })[] {
  const all = computeBadges(u);
  const pos = new Map(keyList(u.badge_order).map((k, i) => [k, i] as const));
  const hidden = new Set(keyList(u.badge_hidden));
  return all
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (pos.get(x.b.key) ?? 1e6 + x.i) - (pos.get(y.b.key) ?? 1e6 + y.i))
    .map(({ b }) => ({ ...b, hidden: hidden.has(b.key) }));
}

/** Badges que aparecem para quem visita o perfil: na ordem escolhida, sem as ocultas. */
export const visibleBadges = (u: UserRow): Badge[] =>
  orderedBadges(u).filter((b) => !b.hidden).map(({ hidden: _h, ...b }) => b);

/** Badges exibidas no perfil, na ordem em que aparecem. */
export function computeBadges(u: UserRow): Badge[] {
  const out: Badge[] = [];

  const isDev = DEVELOPER_DISCORD_IDS.has(u.discord_id);
  const role = ROLE_BADGE[publicRole(u)];
  if (role) out.push(role);

  if (isDev) {
    out.push({ key: 'dev', label: 'Desenvolvedor', desc: 'Desenvolveu e mantém o site da Avenue' });
  }

  const kitty = KITTY_THEMES[u.discord_id];
  if (kitty) {
    out.push({ key: `surpresa-${kitty}`, label: '?????', desc: '?????', color: kitty === 'blue' ? '#1e90ff' : '#e6007e', image: THEME_IMAGE[kitty] });
  }

  for (const key of grantedKeys(u)) out.push(custom.get(key) ?? { key, ...GRANTABLE[key]! });
  for (const b of activeForEveryone()) if (!u.badges.includes(b.key)) out.push(b);

  // O desenvolvedor tem as mesmas tags dos membros, qualquer que seja o cargo
  if (isDev || u.role !== 'visitante') {
    out.push({ key: 'desde', label: 'Na Avenue', desc: `Membro desde ${fmtDate(u.created_at)}` });
  }
  if (!u.discord_id.startsWith('dev:')) {
    out.push({ key: 'discord', label: 'Discord vinculado', desc: 'Conta conectada ao Discord' });
  }
  if (u.links.some((l) => STREAM_HOSTS.test(hostOf(l.url)))) {
    out.push({ key: 'streamer', label: 'Criador de conteúdo', desc: 'Faz live ou vídeos' });
  }
  if (u.games.length >= 3) {
    out.push({ key: 'gamer', label: 'Gamer', desc: 'Joga em vários jogos' });
  }
  if (u.gear.length >= 4) {
    out.push({ key: 'setup', label: 'Setup montado', desc: 'Mostra o setup completo' });
  }
  out.push(...achievementBadges(u.achievements));
  if (u.views >= 100) {
    out.push({ key: 'popular', label: 'Popular', desc: u.show_views ? `${u.views.toLocaleString('pt-BR')} visualizações no perfil` : 'Perfil muito visitado' });
  }
  return out;
}
