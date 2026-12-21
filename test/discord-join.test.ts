import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { joinGuild } from '../src/discord.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const stub = (status: number, calls: { url: string; init: RequestInit }[] = []) => {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(status === 201 ? '{}' : status === 204 ? null : 'erro', { status });
  }) as typeof fetch;
  return calls;
};

test('adiciona a pessoa ao servidor da Avenue pelo bot, mandando o token dela', async () => {
  const calls = stub(201);
  assert.equal(await joinGuild('123', 'tok'), true);
  assert.match(calls[0]!.url, /\/guilds\/932455547431698442\/members\/123$/);
  assert.equal(calls[0]!.init.method, 'PUT');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { access_token: 'tok' });
});

test('quem já está no servidor não é erro', async () => {
  stub(204);
  assert.equal(await joinGuild('123', 'tok'), false);
});

test('sem permissão do bot o erro sobe, para quem chama registrar', async () => {
  stub(403);
  await assert.rejects(() => joinGuild('123', 'tok'), /403/);
});
