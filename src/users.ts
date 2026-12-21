import type { z } from 'zod';
import { canPickTheme, isValidTheme, computeBadges, orderedBadges, visibleBadges, grantDays, grantEventBadge, grantedKeys, isThemeLockedIn, profileTheme, publicRole } from './badges.js';
import { query, queryOne, run, transaction } from './db.js';
import { env } from './env.js';
import { CODE_TTL_MIN } from './roblox.js';
import { trackerUrl } from './valorant.js';
import { RESERVED_USERNAMES, type profileSchema } from './schemas.js';

export const ROLES = ['visitante', 'membro', 'equipe', 'lider', 'fundador'] as const;
export type Role = (typeof ROLES)[number];

// Quanto maior, mais alto na hierarquia
export const ROLE_RANK: Record<Role, number> = {
  visitante: 0,
  membro: 1,
  equipe: 2,
  lider: 3,
  fundador: 4,
};

export const isAdmin = (role: Role) => ROLE_RANK[role] >= ROLE_RANK.lider;

export interface Link { label: string; url: string }
export interface Game { name: string; detail: string }
export interface Gear { category: string; name: string; image: string }

/** O usuário inteiro, montado a partir de users + user_profiles + user_discord + listas. */
export interface UserRow {
  id: number;
  discord_id: string;
  username: string;
  role: Role;
  views: number;
  created_at: string;
  whitelisted: number;
  theme_allowed: number;
  sessions_valid_after: string | null;
  // user_profiles
  display_name: string;
  bio: string;
  location: string;
  avatar_url: string;
  banner_url: string;
  discord: string;
  music_url: string;
  music_title: string;
  avatar_decoration: string;
  name_style: string;
  name_font: string;
  show_activity: number;
  show_views: number;
  link_layout: 'list' | 'grid' | 'icons';
  gate_enabled: number;
  gate_text: string;
  gate_effects: string;
  gate_color: string;
  gate_bg: string;
  theme: string;
  badge_order: string | null;
  badge_hidden: string | null;
  // user_discord
  discord_handle: string;
  discord_name: string;
  discord_avatar: string;
  discord_banner: string;
  discord_accent: string;
  discord_synced_at: string;
  sync_avatar: number;
  sync_banner: number;
  sync_name: number;
  // user_roblox (roblox_id é null até a conta ser verificada)
  roblox_id: string | null;
  roblox_username: string;
  roblox_display_name: string;
  roblox_avatar: string;
  roblox_friends: number;
  roblox_followers: number;
  roblox_created: string;
  roblox_pending_username: string;
  roblox_pending_code: string;
  roblox_pending_at: string | null;
  // user_twitch (twitch_id é null até o canal ser verificado)
  twitch_id: string | null;
  twitch_login: string;
  twitch_display_name: string;
  twitch_avatar: string;
  twitch_type: string;
  twitch_created: string;
  twitch_pending_login: string;
  twitch_pending_code: string;
  twitch_pending_at: string | null;
  // user_tiktok (tiktok_open_id é null sem conta vinculada)
  tiktok_open_id: string | null;
  tiktok_username: string;
  tiktok_display_name: string;
  // user_valorant (valorant_name vazio = sem Riot ID)
  valorant_name: string;
  valorant_tag: string;
  valorant_region: string;
  valorant_level: number;
  valorant_card: string;
  valorant_tier: string;
  valorant_tier_id: number;
  valorant_rr: number;
  valorant_peak_tier: string;
  valorant_peak_tier_id: number;
  // user_links, user_games, user_gear, user_badges
  links: Link[];
  games: Game[];
  gear: Gear[];
  badges: string[];
  /** Conquistas automáticas (user_achievements) */
  achievements: string[];
}

type BaseRow = Omit<UserRow, 'links' | 'games' | 'gear' | 'badges' | 'achievements' | 'discord_synced_at'> & {
  discord_synced_at: string | null;
};

const SELECT_USER = `
  SELECT u.id, u.discord_id, u.username, u.role, u.views, u.created_at, u.whitelisted, u.theme_allowed, u.sessions_valid_after,
         p.display_name, p.bio, p.location, p.avatar_url, p.banner_url, p.discord, p.music_url, p.music_title,
         p.avatar_decoration, p.name_style, p.name_font, p.show_activity, p.show_views, p.link_layout,
         p.gate_enabled, p.gate_text, p.gate_effects, p.gate_color, p.gate_bg, p.theme, p.badge_order, p.badge_hidden,
         d.handle AS discord_handle, d.name AS discord_name, d.avatar_url AS discord_avatar,
         d.banner_url AS discord_banner, d.accent AS discord_accent, d.synced_at AS discord_synced_at,
         d.sync_avatar, d.sync_banner, d.sync_name,
         r.roblox_id, COALESCE(r.username, '') AS roblox_username, COALESCE(r.display_name, '') AS roblox_display_name,
         COALESCE(r.avatar_url, '') AS roblox_avatar, COALESCE(r.friends, 0) AS roblox_friends,
         COALESCE(r.followers, 0) AS roblox_followers, COALESCE(r.account_created, '') AS roblox_created,
         COALESCE(r.pending_username, '') AS roblox_pending_username, COALESCE(r.pending_code, '') AS roblox_pending_code,
         r.pending_at AS roblox_pending_at,
         t.twitch_id, COALESCE(t.login, '') AS twitch_login, COALESCE(t.display_name, '') AS twitch_display_name,
         COALESCE(t.avatar_url, '') AS twitch_avatar, COALESCE(t.broadcaster_type, '') AS twitch_type,
         COALESCE(t.account_created, '') AS twitch_created, COALESCE(t.pending_login, '') AS twitch_pending_login,
         COALESCE(t.pending_code, '') AS twitch_pending_code, t.pending_at AS twitch_pending_at,
         k.open_id AS tiktok_open_id, COALESCE(k.username, '') AS tiktok_username, COALESCE(k.display_name, '') AS tiktok_display_name,
         COALESCE(v.name, '') AS valorant_name, COALESCE(v.tag, '') AS valorant_tag, COALESCE(v.region, '') AS valorant_region,
         COALESCE(v.level, 0) AS valorant_level, COALESCE(v.card_url, '') AS valorant_card, COALESCE(v.tier, '') AS valorant_tier,
         COALESCE(v.tier_id, 0) AS valorant_tier_id, COALESCE(v.rr, 0) AS valorant_rr,
         COALESCE(v.peak_tier, '') AS valorant_peak_tier, COALESCE(v.peak_tier_id, 0) AS valorant_peak_tier_id
  FROM users u
  JOIN user_profiles p ON p.user_id = u.id
  JOIN user_discord d ON d.user_id = u.id
  LEFT JOIN user_roblox r ON r.user_id = u.id
  LEFT JOIN user_twitch t ON t.user_id = u.id
  LEFT JOIN user_tiktok k ON k.user_id = u.id
  LEFT JOIN user_valorant v ON v.user_id = u.id`;

/** Anexa as listas (links, jogos, equipamentos, badges) de vários usuários de uma vez. */
async function hydrate(rows: BaseRow[]): Promise<UserRow[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [links, games, gear, badges, achievements] = await Promise.all([
    query<Link & { user_id: number }>('SELECT user_id, label, url FROM user_links WHERE user_id IN (?) ORDER BY sort_order', [ids]),
    query<Game & { user_id: number }>('SELECT user_id, name, detail FROM user_games WHERE user_id IN (?) ORDER BY sort_order', [ids]),
    query<Gear & { user_id: number }>('SELECT user_id, category, name, image_url AS image FROM user_gear WHERE user_id IN (?) ORDER BY sort_order', [ids]),
    query<{ user_id: number; badge: string }>('SELECT user_id, badge FROM user_badges WHERE user_id IN (?) AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())', [ids]),
    query<{ user_id: number; achievement: string }>('SELECT user_id, achievement FROM user_achievements WHERE user_id IN (?) ORDER BY earned_at', [ids]),
  ]);

  const by = <T extends { user_id: number }>(list: T[], id: number) => list.filter((x) => x.user_id === id);
  return rows.map((r) => ({
    ...r,
    discord_synced_at: r.discord_synced_at ?? '',
    links: by(links, r.id).map(({ label, url }) => ({ label, url })),
    games: by(games, r.id).map(({ name, detail }) => ({ name, detail })),
    gear: by(gear, r.id).map(({ category, name, image }) => ({ category, name, image })),
    badges: by(badges, r.id).map((b) => b.badge),
    achievements: by(achievements, r.id).map((a) => a.achievement),
  }));
}

async function loadUsers(where = '1=1', params: unknown[] = [], order = 'u.id'): Promise<UserRow[]> {
  return hydrate(await query<BaseRow>(`${SELECT_USER} WHERE ${where} ORDER BY ${order}`, params));
}

const loadOne = async (where: string, param: unknown) => (await loadUsers(where, [param]))[0];

export const findByUsername = (username: string) => loadOne('u.username = ?', username);
export const findById = (id: number) => loadOne('u.id = ?', id);
const findByDiscordId = (discordId: string) => loadOne('u.discord_id = ?', discordId);

/** Todos os cadastros, com filtro e ordem opcionais (SQL fixo do código, nunca texto do usuário). */
export const listUsers = (where?: string, order?: string) => loadUsers(where, [], order);

export const countUsers = async () =>
  Number((await queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM users'))!.n);

/** Transforma o nome do Discord em um @usuario válido e livre. */
async function freeUsername(raw: string): Promise<string> {
  let base = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '').slice(0, 16);
  if (base.length < 3) base = `${base}av9`.slice(0, 16);
  if (RESERVED_USERNAMES.has(base.toLowerCase())) base = `${base}_av9`;

  let candidate = base;
  for (let n = 2; await queryOne('SELECT 1 FROM users WHERE username = ?', [candidate]); n++) candidate = `${base}${n}`;
  return candidate;
}

interface DiscordProfile {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string;
  bannerUrl: string;
  accent: string;
}

// Contas `dev:` vêm do atalho de desenvolvimento e não existem no Discord
export const isLinked = (u: UserRow) => !u.discord_id.startsWith('dev:');

/** Copia para o perfil o que o usuário pediu para acompanhar a conta do Discord. */
export async function applySync(id: number) {
  const u = await findById(id);
  if (!u || !isLinked(u)) return;
  await run(
    `UPDATE user_profiles p JOIN user_discord d ON d.user_id = p.user_id SET
       p.avatar_url   = CASE WHEN d.sync_avatar = 1 AND d.avatar_url != '' THEN d.avatar_url ELSE p.avatar_url END,
       p.banner_url   = CASE WHEN d.sync_banner = 1 THEN d.banner_url ELSE p.banner_url END,
       p.display_name = CASE WHEN d.sync_name = 1 AND d.name != '' THEN SUBSTRING(d.name, 1, 40) ELSE p.display_name END
     WHERE p.user_id = ?`,
    [id],
  );
}

/**
 * Entra com a conta do Discord, criando o perfil no primeiro acesso.
 * A cada entrada os dados da conta são atualizados e o que está marcado para
 * sincronizar é copiado para o perfil; o resto do que o usuário editou fica.
 * O primeiro usuário vira fundador.
 */
export async function loginWithDiscord(d: DiscordProfile): Promise<{ user: UserRow; created: boolean }> {
  const existing = await findByDiscordId(d.id);

  if (existing) {
    await run(
      `UPDATE user_discord SET handle = ?, name = ?, avatar_url = ?, banner_url = ?, accent = ?,
         synced_at = UTC_TIMESTAMP() WHERE user_id = ?`,
      [d.handle, d.displayName, d.avatarUrl, d.bannerUrl, d.accent, existing.id],
    );
    await applySync(existing.id);
    return { user: (await findById(existing.id))!, created: false };
  }

  const role: Role = (await countUsers()) === 0 ? 'fundador' : 'visitante';
  const username = await freeUsername(d.handle);

  const id = await transaction(async (tx) => {
    // Todos nascem sem whitelist, sem exceção; só a gestão aprova
    const { insertId } = await tx('INSERT INTO users (discord_id, username, role, whitelisted) VALUES (?, ?, ?, 0)', [
      d.id,
      username,
      role,
    ]);
    await tx('INSERT INTO user_profiles (user_id, display_name, avatar_url, banner_url, discord) VALUES (?, ?, ?, ?, ?)', [
      insertId,
      d.displayName.slice(0, 40),
      d.avatarUrl,
      d.bannerUrl,
      d.handle,
    ]);
    await tx(
      `INSERT INTO user_discord (user_id, handle, name, avatar_url, banner_url, accent, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [insertId, d.handle, d.displayName, d.avatarUrl, d.bannerUrl, d.accent],
    );
    return insertId;
  });

  await grantEventBadge();
  return { user: (await findById(id))!, created: true };
}

type ProfileInput = z.infer<typeof profileSchema>;

/** Salva o que a pessoa editou no painel: perfil, sincronização e as listas. */
export async function saveProfile(id: number, p: ProfileInput, linked: boolean) {
  await transaction(async (tx) => {
    await tx(
      `UPDATE user_profiles SET display_name = ?, bio = ?, location = ?, avatar_url = ?, banner_url = ?, music_url = ?,
         music_title = ?, avatar_decoration = ?, name_style = ?, name_font = ?, discord = ?, show_activity = ?, show_views = ?, link_layout = ?,
         gate_enabled = ?, gate_text = ?, gate_effects = ?, gate_color = ?, gate_bg = ? WHERE user_id = ?`,
      [p.displayName, p.bio, p.location, p.avatarUrl, p.bannerUrl, p.musicUrl, p.musicTitle, p.avatarDecoration, p.nameStyle, p.nameFont, p.discord, Number(p.showActivity), Number(p.showViews), p.linkLayout,
        Number(p.gate.enabled), p.gate.text || 'click to enter...', [...new Set(p.gate.effects)].join(','), p.gate.color.toLowerCase(), p.gate.bg.toLowerCase(), id],
    );
    // Conta sem Discord de verdade (atalho de dev) não tem o que sincronizar
    await tx('UPDATE user_discord SET sync_avatar = ?, sync_banner = ?, sync_name = ? WHERE user_id = ?', [
      Number(linked && p.syncAvatar),
      Number(linked && p.syncBanner),
      Number(linked && p.syncName),
      id,
    ]);

    await replaceList(tx, 'user_links', ['label', 'url'], id, p.links.map((l) => [l.label, l.url]));
    await replaceList(tx, 'user_games', ['name', 'detail'], id, p.games.map((g) => [g.name, g.detail]));
    await replaceList(tx, 'user_gear', ['category', 'name', 'image_url'], id, p.gear.map((g) => [g.category, g.name, g.image]));
  });
}

/** Troca a lista inteira do usuário, guardando a ordem em sort_order. */
async function replaceList(
  tx: typeof run,
  table: 'user_links' | 'user_games' | 'user_gear',
  columns: string[],
  userId: number,
  items: string[][],
) {
  await tx(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
  if (items.length === 0) return;
  await tx(`INSERT INTO ${table} (user_id, sort_order, ${columns.join(', ')}) VALUES ?`, [
    items.map((values, i) => [userId, i, ...values]),
  ]);
}

export const setRole = (id: number, role: Role) => run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
export const setUsername = (id: number, username: string) => run('UPDATE users SET username = ? WHERE id = ?', [username, id]);
export const setThemeAllowed = (id: number, allowed: boolean) => run('UPDATE users SET theme_allowed = ? WHERE id = ?', [Number(allowed), id]);
export const setTheme = (id: number, theme: string) => run('UPDATE user_profiles SET theme = ? WHERE user_id = ?', [theme, id]);
export const setViews = (id: number, views: number) => run('UPDATE users SET views = ? WHERE id = ?', [views, id]);
// Perfil, listas, badges e visualizações caem junto (ON DELETE CASCADE)
export const deleteUser = (id: number) => run('DELETE FROM users WHERE id = ?', [id]);

export async function setBadges(id: number, badges: string[]) {
  await transaction(async (tx) => {
    // Quem já tinha a badge mantém o prazo; badge com duração começa a contar agora
    const had = await query<{ badge: string; expires_at: string | null }>(
      'SELECT badge, expires_at FROM user_badges WHERE user_id = ? AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())',
      [id],
    );
    const kept = new Map(had.map((r) => [r.badge, r.expires_at]));
    await tx('DELETE FROM user_badges WHERE user_id = ?', [id]);
    if (badges.length === 0) return;
    const rows = badges.map((b) => {
      const days = grantDays(b);
      const expires = kept.has(b)
        ? kept.get(b)!
        : days
          ? new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
          : null;
      return [id, b, expires];
    });
    await tx('INSERT INTO user_badges (user_id, badge, expires_at) VALUES ?', [rows]);
  });
}

/** Guarda a ordem e as badges escondidas; só vale para chaves que a pessoa realmente tem. */
export async function setBadgePrefs(u: UserRow, order: string[], hidden: string[]) {
  const have = new Set(computeBadges(u).map((b) => b.key));
  const ord = [...new Set(order)].filter((k) => have.has(k));
  const hid = [...new Set(hidden)].filter((k) => have.has(k));
  await run('UPDATE user_profiles SET badge_order = ?, badge_hidden = ? WHERE user_id = ?', [ord.join(',') || null, hid.join(',') || null, u.id]);
}

export function toPublic(u: UserRow) {
  return {
    username: u.username,
    displayName: u.display_name,
    bio: u.bio,
    location: u.location,
    avatarUrl: u.avatar_url,
    bannerUrl: u.banner_url,
    musicUrl: u.music_url,
    musicTitle: u.music_title,
    avatarDecoration: u.avatar_decoration,
    nameStyle: u.name_style,
    nameFont: u.name_font,
    bannerColor: u.discord_accent,
    badges: visibleBadges(u),
    theme: profileTheme(u),
    hasActivity: Boolean(u.show_activity) && isLinked(u),
    discord: u.discord,
    role: publicRole(u),
    links: u.links,
    linkLayout: u.link_layout,
    gate: {
      enabled: Boolean(u.gate_enabled),
      text: u.gate_text,
      effects: u.gate_effects ? u.gate_effects.split(',').filter((x) => x !== 'snow') : [],
      color: u.gate_color,
      bg: u.gate_bg,
    },
    games: u.games,
    gear: u.gear,
    roblox: u.roblox_id
      ? {
          id: u.roblox_id,
          username: u.roblox_username,
          displayName: u.roblox_display_name,
          avatarUrl: u.roblox_avatar,
          friends: u.roblox_friends,
          followers: u.roblox_followers,
          createdAt: u.roblox_created,
          url: `https://www.roblox.com/users/${u.roblox_id}/profile`,
        }
      : null,
    twitch: u.twitch_id
      ? {
          login: u.twitch_login,
          displayName: u.twitch_display_name,
          avatarUrl: u.twitch_avatar,
          broadcasterType: u.twitch_type,
          createdAt: u.twitch_created,
          url: `https://www.twitch.tv/${u.twitch_login}`,
        }
      : null,
    tiktok: u.tiktok_open_id
      ? {
          username: u.tiktok_username,
          displayName: u.tiktok_display_name,
          url: u.tiktok_username ? `https://www.tiktok.com/@${u.tiktok_username}` : 'https://www.tiktok.com',
        }
      : null,
    valorant: u.valorant_name
      ? {
          riotId: `${u.valorant_name}#${u.valorant_tag}`,
          region: u.valorant_region,
          level: u.valorant_level,
          cardUrl: u.valorant_card,
          tier: u.valorant_tier,
          tierId: u.valorant_tier_id,
          rr: u.valorant_rr,
          peakTier: u.valorant_peak_tier,
          peakTierId: u.valorant_peak_tier_id,
          trackerUrl: trackerUrl(u.valorant_name, u.valorant_tag),
        }
      : null,
    // Contagem escondida pelo dono não sai na API pública
    views: u.show_views ? u.views : 0,
    showViews: Boolean(u.show_views),
    createdAt: u.created_at,
  };
}

// Discord IDs com acesso à gestão (/owner). Dono e quem ele liberou.
const MANAGER_DISCORD_IDS = new Set(['504882460106948619', '257980670310088705']);
export const canManage = (u: UserRow) => MANAGER_DISCORD_IDS.has(u.discord_id);

// Na DEV (NODE_ENV=development com o site em localhost) ninguém precisa de whitelist
const WHITELIST_OFF = env.NODE_ENV === 'development' && ['localhost', '127.0.0.1'].includes(new URL(env.WEB_URL).hostname);

/** Mesma regra de isWhitelisted, para usar em consultas (gestores têm perfil mesmo sem pedir a whitelist). */
export const WHITELISTED_SQL = WHITELIST_OFF ? '1=1' : `(u.whitelisted = 1 OR u.discord_id IN (${[...MANAGER_DISCORD_IDS].map((id) => `'${id}'`).join(', ')}))`;

/** Só quem passou pela whitelist (ou é da gestão) tem perfil público. */
export const isWhitelisted = (u: UserRow) => WHITELIST_OFF || Boolean(u.whitelisted) || canManage(u);

/** Pedido de vínculo ainda esperando o código na bio (vence em CODE_TTL_MIN minutos). */
function pendingCode(username: string, code: string, at: string | null) {
  if (!code || !at) return null;
  const expiresAt = Date.parse(at.replace(' ', 'T') + 'Z') + CODE_TTL_MIN * 60_000;
  if (Number.isNaN(expiresAt) || expiresAt < Date.now()) return null;
  return { username, code, expiresAt: new Date(expiresAt).toISOString() };
}

const pendingRoblox = (u: UserRow) => pendingCode(u.roblox_pending_username, u.roblox_pending_code, u.roblox_pending_at);
const pendingTwitch = (u: UserRow) => pendingCode(u.twitch_pending_login, u.twitch_pending_code, u.twitch_pending_at);

export const toPrivate = (u: UserRow) => ({
  ...toPublic(u),
  /** Todas as badges (com as ocultas) na ordem escolhida, para a tela de personalizar */
  allBadges: orderedBadges(u),
  id: u.id,
  role: u.role,
  canManage: canManage(u),
  canPickTheme: canPickTheme(u),
  themeChoice: canPickTheme(u) && isValidTheme(u.theme) ? u.theme : '',
  themeAllowedByOwner: Boolean(u.theme_allowed),
  themeAlwaysAllowed: isThemeLockedIn(u),
  views: u.views,
  whitelisted: isWhitelisted(u),
  syncAvatar: Boolean(u.sync_avatar),
  syncBanner: Boolean(u.sync_banner),
  syncName: Boolean(u.sync_name),
  showActivity: Boolean(u.show_activity),
  robloxPending: pendingRoblox(u),
  twitchPending: pendingTwitch(u),
  /** O site tem as chaves da Twitch: dá para vincular canais */
  twitchEnabled: Boolean(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET),
  /** O site tem as chaves do TikTok: dá para vincular a conta por login */
  tiktokEnabled: Boolean(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET),
  /** O site tem chave da HenrikDev: o rank é puxado sozinho */
  valorantRank: Boolean(env.HENRIK_API_KEY),
  discordAccount: {
    linked: isLinked(u),
    handle: u.discord_handle,
    name: u.discord_name,
    avatarUrl: u.discord_avatar,
    bannerUrl: u.discord_banner,
    accent: u.discord_accent,
    syncedAt: u.discord_synced_at,
  },
});

export const toCard = (u: UserRow) => ({
  username: u.username,
  displayName: u.display_name,
  avatarUrl: u.avatar_url,
  bannerUrl: u.banner_url,
  nameStyle: u.name_style,
  nameFont: u.name_font,
  role: publicRole(u),
  grants: grantedKeys(u),
});
