import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guard } from '../src/external.js';

function rig(handler: () => Response | Promise<Response>) {
  let t = 1_000_000;
  let calls = 0;
  const send = (async () => {
    calls++;
    return handler();
  }) as unknown as typeof fetch;
  const g = new Guard(() => t, send);
  return { g, calls: () => calls, tick: (ms: number) => (t += ms) };
}
const json = (status = 200) => new Response('{"ok":true}', { status, headers: { 'content-type': 'application/json' } });

test('cache devolve a mesma resposta sem chamar de novo e expira no prazo', async () => {
  const r = rig(() => json());
  for (let i = 0; i < 3; i++) assert.deepEqual(await (await r.g.fetch('roblox', 'https://x/a', {}, { ttlMs: 1000 })).json(), { ok: true });
  assert.equal(r.calls(), 1);
  assert.equal(r.g.stats.roblox.cacheHits, 2);
  r.tick(1001);
  await r.g.fetch('roblox', 'https://x/a', {}, { ttlMs: 1000 });
  assert.equal(r.calls(), 2);
});

test('chamadas iguais ao mesmo tempo viram uma só', async () => {
  const r = rig(() => json());
  await Promise.all([1, 2, 3].map(() => r.g.fetch('twitch', 'https://x/b', {}, { ttlMs: 1000 })));
  assert.equal(r.calls(), 1);
});

test('sem ttl não guarda cache; erro não é guardado', async () => {
  const r = rig(() => json(404));
  await r.g.fetch('roblox', 'https://x/c', {}, { ttlMs: 1000 });
  await r.g.fetch('roblox', 'https://x/c', {}, { ttlMs: 1000 });
  assert.equal(r.calls(), 2);
});

test('passou do limite por minuto responde 429 sem chamar o serviço e libera depois', async () => {
  const r = rig(() => json());
  for (let i = 0; i < 30; i++) await r.g.fetch('valorant', `https://x/${i}`);
  const over = await r.g.fetch('valorant', 'https://x/over');
  assert.equal(over.status, 429);
  assert.equal(r.calls(), 30);
  assert.equal(r.g.stats.valorant.rateLimited, 1);
  r.tick(60_001);
  assert.equal((await r.g.fetch('valorant', 'https://x/after')).status, 200);
});

test('falhas seguidas abrem o disjuntor e ele fecha sozinho', async () => {
  const r = rig(() => json(503));
  for (let i = 0; i < 5; i++) await r.g.fetch('twitch', `https://x/${i}`);
  assert.equal(r.g.health('twitch'), 'fora');
  const blocked = await r.g.fetch('twitch', 'https://x/blocked');
  assert.equal(blocked.status, 503);
  assert.equal(r.calls(), 5);
  r.tick(30_001);
  assert.notEqual(r.g.health('twitch'), 'fora');
});

test('erro de rede conta como falha e propaga; 404 não é falha do serviço', async () => {
  const bad = rig(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(bad.g.fetch('tiktok', 'https://x/d'));
  assert.equal(bad.g.stats.tiktok.failures, 1);
  assert.equal(bad.g.health('tiktok'), 'degradado');
  const nf = rig(() => json(404));
  await nf.g.fetch('roblox', 'https://x/e');
  assert.equal(nf.g.stats.roblox.failures, 0);
  assert.equal(nf.g.health('roblox'), 'ok');
  assert.equal(nf.g.health('roblox', false), 'sem-uso');
});
