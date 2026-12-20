import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, requireWhitelisted } from '../auth.js';
import { sameSiteOnly } from '../csrf.js';
import { cleanGiftMessage } from '../gift-message.js';
import { queryOne, run } from '../db.js';
import { SALE_OFF, priceNow, saleEndsAt, saleItems } from '../shop-catalog.js';
import { CATALOG, ShopError, buyDecoration, coinBalance, decorationUrl, giftDecoration, notifyGift, openGift, ownedDecorations, ownsDecoration, pendingGifts, recentCoins, shopItem } from '../shop.js';
import { findByUsername, isWhitelisted } from '../users.js';

const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
const idBody = z.object({ id: z.string().regex(/^[a-z0-9-]{1,48}$/) });
const giftBody = z.object({
  id: idBody.shape.id,
  to: z.string().trim().toLowerCase().regex(/^[a-z0-9_.-]{1,32}$/),
  message: z.string().trim().max(140).default(''),
});
const equipBody = z.object({ id: z.union([idBody.shape.id, z.literal('')]) });

export default async function shopRoutes(app: FastifyInstance) {
  // Saldo, compras e presentes são privados: nenhum cache (do navegador ou de proxy) guarda isso
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/me/')) reply.header('Cache-Control', 'private, no-store');
  });

  // Catálogo público: o site mostra a vitrine inteira, com preço, para quem ainda nem entrou
  app.get('/shop/decorations', limit(60), async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=300');
    return CATALOG.map((i) => ({ id: i.id, name: i.name, collection: i.collection, category: i.category, url: decorationUrl(i), price: i.price }));
  });

  // Seleção da Avenue: as 5 decorações com desconto agora e quando a promoção acaba
  app.get('/shop/featured', limit(120), async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=20');
    const now = Date.now();
    return {
      off: SALE_OFF,
      endsAt: new Date(saleEndsAt(now)).toISOString(),
      items: saleItems(now).map((i) => ({ id: i.id, price: i.price, salePrice: priceNow(i, now) })),
    };
  });

  // Saldo, o que a pessoa já tem e o que está usando
  app.get('/me/shop', { preHandler: requireUser, ...limit(60) }, async (req) => {
    const me = req.currentUser!;
    const [balance, owned, history] = await Promise.all([coinBalance(me.id), ownedDecorations(me.id), recentCoins(me.id)]);
    return {
      balance,
      owned,
      equipped: me.avatar_decoration ?? '',
      history: history.map((h) => ({ kind: h.kind, ref: h.ref, amount: Number(h.amount), at: h.created_at })),
    };
  });

  app.post('/me/shop/buy', { preHandler: [sameSiteOnly, requireWhitelisted], ...limit(20) }, async (req, reply) => {
    const parsed = idBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Decoração inválida' });
    try {
      const out = await buyDecoration(req.currentUser!.id, parsed.data.id);
      req.log.info({ userId: req.currentUser!.id, deco: parsed.data.id }, 'loja: compra');
      return out;
    } catch (err) {
      if (err instanceof ShopError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // Usa uma decoração comprada ('' tira a decoração)
  app.post('/me/shop/equip', { preHandler: [sameSiteOnly, requireWhitelisted], ...limit(30) }, async (req, reply) => {
    const parsed = equipBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Decoração inválida' });
    const me = req.currentUser!;
    const { id } = parsed.data;
    let url = '';
    if (id) {
      const item = shopItem(id);
      if (!item) return reply.code(404).send({ error: 'Decoração não encontrada' });
      if (!(await ownsDecoration(me.id, id))) {
        req.log.warn({ userId: me.id, deco: id }, 'loja: tentou usar decoração que não comprou');
        return reply.code(403).send({ error: 'Compre esta decoração antes de usar' });
      }
      url = decorationUrl(item);
    }
    await run('UPDATE user_profiles SET avatar_decoration = ? WHERE user_id = ?', [url, me.id]);
    return { equipped: url };
  });

  // Presente para outra pessoa: ela já fica com a decoração e vê o presente abrir no painel
  app.post('/me/shop/gift', { preHandler: [sameSiteOnly, requireWhitelisted], ...limit(15) }, async (req, reply) => {
    const parsed = giftBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Presente inválido' });
    const me = req.currentUser!;
    const { id, to } = parsed.data;
    const message = cleanGiftMessage(parsed.data.message);
    if (message === null) return reply.code(400).send({ error: 'A mensagem não pode ter links nem marcações' });
    const target = await findByUsername(to);
    // Mesma resposta para quem não existe, não tem perfil ou bloqueou: não revela quem bloqueou quem
    const blocked = target ? await queryOne('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [target.id, me.id]) : undefined;
    if (!target || !isWhitelisted(target) || blocked) return reply.code(404).send({ error: 'Não achamos essa pessoa' });
    try {
      const out = await giftDecoration(me.id, target.id, id, message);
      req.log.info({ from: me.id, to: target.id, deco: id }, 'loja: presente');
      await notifyGift(target.id, me.id, me.display_name || me.username, shopItem(id)!.name);
      return { balance: out.balance, to: { username: target.username, displayName: target.display_name } };
    } catch (err) {
      if (err instanceof ShopError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  app.get('/me/gifts', { preHandler: requireUser, ...limit(60) }, async (req) => pendingGifts(req.currentUser!.id));

  app.post<{ Params: { id: string } }>('/me/gifts/:id/open', { preHandler: [sameSiteOnly, requireUser], ...limit(60) }, async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return reply.code(400).send({ error: 'Presente inválido' });
    await openGift(req.currentUser!.id, id);
    return reply.code(204).send();
  });
}
