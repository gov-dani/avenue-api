import { readFileSync } from 'node:fs';

/** Uma decoração à venda. O arquivo fica em web/public/decorations. */
export interface ShopItem {
  id: string;
  name: string;
  collection: string;
  /** Chave da categoria (anime, disney, games...); os rótulos ficam em web/lib/shop.ts */
  category: string;
  file: string;
  price: number;
}

// catalog/decoracoes.json é gerado a partir das imagens; a API confere o preço aqui, nunca pelo que o site manda
export const CATALOG: ShopItem[] = JSON.parse(readFileSync(new URL('../catalog/decoracoes.json', import.meta.url), 'utf8'));
const BY_ID = new Map(CATALOG.map((i) => [i.id, i]));

export const shopItem = (id: string) => BY_ID.get(id);
export const decorationUrl = (item: ShopItem) => `/decorations/${item.file}`;

/** As decorações da loja pelo caminho que o perfil guarda (/decorations/arquivo). */
const BY_URL = new Map(CATALOG.map((i) => [decorationUrl(i), i]));
export const shopItemByUrl = (url: string) => BY_URL.get(url);

// ---- Seleção da Avenue: 5 decorações com 50% de desconto, trocadas a cada 12 horas ----
export const SALE_MS = 12 * 60 * 60_000;
export const SALE_OFF = 50;
export const SALE_COUNT = 5;
// As janelas começam à meia-noite e ao meio-dia de Brasília (UTC-3)
const BRT_MS = 3 * 60 * 60_000;

export const saleSlot = (now = Date.now()) => Math.floor((now - BRT_MS) / SALE_MS);
export const saleEndsAt = (now = Date.now()) => (saleSlot(now) + 1) * SALE_MS + BRT_MS;

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const saleCache = new Map<number, ShopItem[]>();

/** As decorações em promoção na janela de 12 horas que contém `now`. O sorteio sai só do horário. */
export function saleItems(now = Date.now()): ShopItem[] {
  const slot = saleSlot(now);
  const hit = saleCache.get(slot);
  if (hit) return hit;
  const rnd = seeded(slot * 2654435761);
  const pool = [...CATALOG];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  // Uma de cada categoria, para a seleção ser variada
  const seen = new Set<string>();
  const out: ShopItem[] = [];
  for (const item of pool) {
    if (seen.has(item.category)) continue;
    seen.add(item.category);
    out.push(item);
    if (out.length === SALE_COUNT) break;
  }
  saleCache.clear();
  saleCache.set(slot, out);
  return out;
}

/** Preço de verdade agora: metade do preço para quem está na seleção, o preço cheio para o resto. */
export function priceNow(item: ShopItem, now = Date.now()): number {
  return saleItems(now).some((i) => i.id === item.id) ? Math.ceil((item.price * (100 - SALE_OFF)) / 100) : item.price;
}
