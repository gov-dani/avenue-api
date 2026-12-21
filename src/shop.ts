import { query, queryOne, run, transaction } from './db.js';
import { notifyUser } from './inbox.js';
import { priceNow, shopItem } from './shop-catalog.js';

export { CATALOG, decorationUrl, priceNow, shopItem, shopItemByUrl, type ShopItem } from './shop-catalog.js';

/** Teto de um único ganho e os motivos que podem render moedas. */
const MAX_AWARD = 5000;
// 'xp' é o espelho do XP; os outros são extras em moedas das missões especiais e da atividade no Discord
const EARN_KINDS = new Set(['xp', 'discord', 'temporada', 'epica', 'cadeia']);

/** Limites contra abuso de presentes: no dia, no total e para a mesma pessoa. */
export const GIFT_LIMITS = { perDay: 20, perRecipientPerDay: 3 } as const;

/** Contas (Discord ID) com AV9coins infinitas: o saldo não desce e comprar ou presentear nunca falta. */
const UNLIMITED_DISCORD_IDS = new Set(['504882460106948619']);
const UNLIMITED_BALANCE = 999_999_999;

async function hasUnlimitedCoins(userId: number): Promise<boolean> {
  const row = await queryOne<{ discord_id: string }>('SELECT discord_id FROM users WHERE id = ?', [userId]);
  return !!row && UNLIMITED_DISCORD_IDS.has(row.discord_id);
}

export async function coinBalance(userId: number): Promise<number> {
  if (await hasUnlimitedCoins(userId)) return UNLIMITED_BALANCE;
  const row = await queryOne<{ s: number | null }>('SELECT SUM(amount) AS s FROM coin_log WHERE user_id = ?', [userId]);
  return Number(row?.s ?? 0);
}

/** Dá AV9coins uma única vez por (kind, ref). Devolve false se a pessoa já tinha ganhado este. */
export async function awardCoins(userId: number, kind: string, ref: string, amount: number): Promise<boolean> {
  // Só ganho inteiro e pequeno; gasto nunca passa por aqui (compra e presente têm a própria trava de saldo)
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_AWARD) return false;
  if (!EARN_KINDS.has(kind)) return false;
  const res = await run('INSERT IGNORE INTO coin_log (user_id, kind, ref, amount) VALUES (?, ?, ?, ?)', [userId, kind, ref.slice(0, 80), amount]);
  return res.affectedRows > 0;
}

export async function ownedDecorations(userId: number): Promise<string[]> {
  const rows = await query<{ deco_id: string }>('SELECT deco_id FROM user_decorations WHERE user_id = ? ORDER BY created_at DESC', [userId]);
  return rows.map((r) => r.deco_id);
}

export async function ownsDecoration(userId: number, id: string): Promise<boolean> {
  return !!(await queryOne('SELECT 1 FROM user_decorations WHERE user_id = ? AND deco_id = ?', [userId, id]));
}

/** Se o banco desistir de uma transação por deadlock ou espera longa, tenta de novo (a transação inteira já foi desfeita). */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const errno = (err as { errno?: number }).errno;
      if ((errno === 1213 || errno === 1205) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 40 * attempt));
        continue;
      }
      throw err;
    }
  }
}

export class ShopError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Compra uma decoração: o preço sai do saldo e a decoração entra na coleção, tudo junto ou nada. */
export async function buyDecoration(userId: number, id: string): Promise<{ balance: number }> {
  const item = shopItem(id);
  if (!item) throw new ShopError('Decoração não encontrada', 404);
  const price = priceNow(item); // o preço vem sempre do servidor, com a promoção de agora
  const unlimited = await hasUnlimitedCoins(userId);
  await withRetry(() => transaction(async (tx) => {
    // Trava a conta durante a compra: duas compras ao mesmo tempo não gastam o mesmo saldo duas vezes
    await tx('UPDATE users SET id = id WHERE id = ?', [userId]);
    try {
      await tx('INSERT INTO user_decorations (user_id, deco_id, price) VALUES (?, ?, ?)', [userId, id, price]);
    } catch (err) {
      if ((err as { errno?: number }).errno === 1062) throw new ShopError('Você já tem esta decoração', 409);
      throw err;
    }
    const res = await tx(
      `INSERT INTO coin_log (user_id, kind, ref, amount)
       SELECT ?, 'compra', ?, ? FROM DUAL
       WHERE ? OR (SELECT COALESCE(SUM(amount), 0) FROM coin_log WHERE user_id = ?) >= ?`,
      [userId, id, -price, unlimited, userId, price],
    );
    if (res.affectedRows === 0) throw new ShopError('Saldo de AV9coins insuficiente', 402);
  }));
  return { balance: await coinBalance(userId) };
}

export const recentCoins = (userId: number, limit = 10) =>
  query<{ kind: string; ref: string; amount: number; created_at: string }>(
    'SELECT kind, ref, amount, created_at FROM coin_log WHERE user_id = ? ORDER BY id DESC LIMIT ?',
    [userId, limit],
  );

export interface GiftView {
  id: number;
  decoId: string;
  message: string;
  at: string;
  from: { username: string; displayName: string; avatarUrl: string };
}

/**
 * Compra uma decoração para outra pessoa. O preço sai do saldo de quem manda e a decoração
 * já entra na coleção de quem recebe; o presente fica "fechado" até ela abrir no painel.
 */
export async function giftDecoration(fromId: number, toId: number, id: string, message: string): Promise<{ balance: number; giftId: number }> {
  const item = shopItem(id);
  if (!item) throw new ShopError('Decoração não encontrada', 404);
  if (fromId === toId) throw new ShopError('Para você mesmo, use o botão de comprar', 400);
  const price = priceNow(item);
  const unlimited = await hasUnlimitedCoins(fromId);
  const giftId = await withRetry(() => transaction(async (tx) => {
    // Trava as duas contas sempre na mesma ordem: dois amigos se presenteando ao mesmo tempo não travam um ao outro
    const [a, b] = fromId < toId ? [fromId, toId] : [toId, fromId];
    await tx('SELECT id FROM users WHERE id IN (?, ?) ORDER BY id FOR UPDATE', [a, b]);
    // Freio contra spam e golpe por presente: dentro da trava, então rajada paralela não passa
    const [day] = (await tx(
      `SELECT COUNT(*) AS n, COALESCE(SUM(to_user = ?), 0) AS same FROM decoration_gifts WHERE from_user = ? AND created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY`,
      [toId, fromId],
    )) as unknown as { n: number; same: number }[];
    if (Number(day?.n ?? 0) >= GIFT_LIMITS.perDay) throw new ShopError('Você já mandou muitos presentes hoje. Tente de novo amanhã.', 429);
    if (Number(day?.same ?? 0) >= GIFT_LIMITS.perRecipientPerDay) throw new ShopError('Você já presenteou esta pessoa várias vezes hoje.', 429);
    try {
      await tx('INSERT INTO user_decorations (user_id, deco_id, price) VALUES (?, ?, ?)', [toId, id, price]);
    } catch (err) {
      if ((err as { errno?: number }).errno === 1062) throw new ShopError('Essa pessoa já tem esta decoração', 409);
      throw err;
    }
    const res = await tx(
      `INSERT INTO coin_log (user_id, kind, ref, amount)
       SELECT ?, 'presente', ?, ? FROM DUAL
       WHERE ? OR (SELECT COALESCE(SUM(amount), 0) FROM coin_log WHERE user_id = ?) >= ?`,
      [fromId, `${id}>${toId}`, -price, unlimited, fromId, price],
    );
    if (res.affectedRows === 0) throw new ShopError('Saldo de AV9coins insuficiente', 402);
    const gift = await tx('INSERT INTO decoration_gifts (from_user, to_user, deco_id, price, message) VALUES (?, ?, ?, ?, ?)', [fromId, toId, id, price, message]);
    return gift.insertId;
  }));
  return { balance: await coinBalance(fromId), giftId };
}

/** Presentes que a pessoa ainda não viu abrir, do mais antigo para o mais novo. */
export async function pendingGifts(userId: number): Promise<GiftView[]> {
  const rows = await query<{ id: number; deco_id: string; message: string; created_at: string; username: string; display_name: string; avatar_url: string }>(
    `SELECT g.id, g.deco_id, g.message, g.created_at, u.username, p.display_name, p.avatar_url
     FROM decoration_gifts g JOIN users u ON u.id = g.from_user JOIN user_profiles p ON p.user_id = g.from_user
     WHERE g.to_user = ? AND g.opened_at IS NULL ORDER BY g.id LIMIT 20`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    decoId: r.deco_id,
    message: r.message,
    at: r.created_at,
    from: { username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url },
  }));
}

export async function openGift(userId: number, giftId: number): Promise<boolean> {
  const res = await run('UPDATE decoration_gifts SET opened_at = NOW() WHERE id = ? AND to_user = ? AND opened_at IS NULL', [giftId, userId]);
  return res.affectedRows > 0;
}

export const notifyGift = (toId: number, fromId: number, fromName: string, decoName: string) =>
  notifyUser(toId, 'gift', `${fromName} te deu um presente: ${decoName}`, '/painel', fromId).catch(() => {});
