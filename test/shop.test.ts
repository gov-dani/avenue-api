import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CATALOG, SALE_MS, priceNow, saleEndsAt, saleItems, saleSlot } from '../src/shop-catalog.js';

describe('loja: catálogo de decorações', () => {
  it('tem ids únicos e curtos o bastante para caber no perfil', () => {
    assert.equal(new Set(CATALOG.map((i) => i.id)).size, CATALOG.length);
    for (const i of CATALOG) {
      assert.match(i.id, /^[a-z0-9-]{1,40}$/);
      // O perfil guarda o caminho inteiro em avatar_decoration VARCHAR(64) e o schema só aceita este formato
      assert.match(`/decorations/${i.file}`, /^\/decorations\/[a-z0-9-]+\.(gif|webp)$/);
      assert.ok(`/decorations/${i.file}`.length <= 64, i.id);
      assert.ok(Number.isInteger(i.price) && i.price > 0, i.id);
    }
  });

  it('cada decoração tem o arquivo no site', () => {
    const dir = new URL('../../avenue-web-main/public/decorations/', import.meta.url);
    if (!existsSync(dir)) return; // API sozinha (deploy): sem o site por perto
    for (const i of CATALOG) assert.ok(existsSync(new URL(i.file, dir)), `falta ${i.file}`);
  });
});

describe('loja: seleção com 50% de desconto', () => {
  const t0 = Date.UTC(2026, 11, 20, 15, 0, 0); // 12h em Brasília

  it('sorteia 5 decorações de categorias diferentes, sempre as mesmas dentro da janela', () => {
    const a = saleItems(t0);
    assert.equal(a.length, 5);
    assert.equal(new Set(a.map((i) => i.category)).size, 5);
    assert.deepEqual(saleItems(t0 + 60_000).map((i) => i.id), a.map((i) => i.id));
  });

  it('troca a cada 12 horas, à meia-noite e ao meio-dia de Brasília', () => {
    assert.equal(saleEndsAt(t0) - t0 <= SALE_MS, true);
    const end = new Date(saleEndsAt(t0));
    assert.ok([3, 15].includes(end.getUTCHours()) && end.getUTCMinutes() === 0);
    assert.notEqual(saleSlot(t0), saleSlot(saleEndsAt(t0)));
    assert.notDeepEqual(saleItems(saleEndsAt(t0)).map((i) => i.id), saleItems(t0).map((i) => i.id));
  });

  it('cobra metade (arredondada para cima) só de quem está na seleção', () => {
    const on = saleItems(t0)[0]!;
    assert.equal(priceNow(on, t0), Math.ceil(on.price / 2));
    const off = CATALOG.find((i) => !saleItems(t0).some((s) => s.id === i.id))!;
    assert.equal(priceNow(off, t0), off.price);
  });
});

describe('loja: segurança', () => {
  it('mensagem de presente: tira caracteres invisíveis e recusa links e marcações', async () => {
    const { cleanGiftMessage } = await import('../src/gift-message.js');
    assert.equal(cleanGiftMessage('  Parabéns,\n\n  amigo!  '), 'Parabéns, amigo!');
    assert.equal(cleanGiftMessage('oi\u200b\u202etudo'), 'oi tudo');
    for (const bad of ['veja https://x.com', 'www.golpe.com', 'entra em discord.gg/abc', 'meu site.com', '@everyone olha']) {
      assert.equal(cleanGiftMessage(bad), null, bad);
    }
  });

  it('migration das travas do ledger existe e usa CHECK', async () => {
    const { readFile } = await import('node:fs/promises');
    const sql = await readFile(new URL('../migrations/0003_loja_travas.sql', import.meta.url), 'utf8');
    assert.match(sql, /chk_coin_sign/);
    assert.match(sql, /chk_gift_not_self/);
  });
});
