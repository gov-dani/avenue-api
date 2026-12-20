// Testes de rota: sobem a API inteira (buildApp) contra um banco de teste e usam app.inject, sem abrir porta.
// Precisam de MySQL; sem ele o arquivo inteiro é pulado em vez de falhar.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import net from 'node:net';

process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'avenue_test';
process.env.LOG_LEVEL = 'silent';

const dbUp = await new Promise<boolean>((resolve) => {
  const s = net.connect({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306) });
  s.once('connect', () => (s.destroy(), resolve(true)));
  s.once('error', () => resolve(false));
});

const skip = dbUp ? false : 'MySQL indisponível';

type App = Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
let app: App;
let db: typeof import('../src/db.js');
let userId = 0;
const username = `t_${Date.now().toString(36)}`;

const cookie = (token: string) => ({ ag_session: token });
const sign = (iatOffsetSec = 0) => app.jwt.sign({ id: userId, iat: Math.floor(Date.now() / 1000) + iatOffsetSec });

before(async () => {
  if (!dbUp) return;
  db = await import('../src/db.js');
  const { buildApp } = await import('../src/app.js');
  app = await buildApp();
  await app.ready();
  const res = await db.run('INSERT INTO users (discord_id, username) VALUES (?, ?)', [`test-${username}`, username]);
  userId = res.insertId;
  await db.run('INSERT INTO user_profiles (user_id, display_name) VALUES (?, ?)', [userId, username]);
  await db.run('INSERT INTO user_discord (user_id) VALUES (?)', [userId]);
});

after(async () => {
  if (!dbUp) return;
  if (userId) await db.run('DELETE FROM users WHERE id = ?', [userId]);
  await app.close();
  await db.pool.end();
});

test('/health responde ok com o banco e devolve X-Request-Id', { skip }, async () => {
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, db: true });
  assert.ok(res.headers['x-request-id']);
});

test('cabeçalhos de segurança saem em toda resposta', { skip }, async () => {
  const res = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'DENY');
});

test('/auth/me sem sessão ou com cookie forjado dá 401', { skip }, async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me' })).statusCode, 401);
  const forged = await app.inject({ method: 'GET', url: '/auth/me', cookies: cookie('nao.e.um.jwt') });
  assert.equal(forged.statusCode, 401);
});

test('/auth/me com sessão válida devolve o usuário', { skip }, async () => {
  const res = await app.inject({ method: 'GET', url: '/auth/me', cookies: cookie(sign()) });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().username, username);
});

test('token com id de usuário que não existe dá 401', { skip }, async () => {
  const ghost = app.jwt.sign({ id: 2_000_000_000 });
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', cookies: cookie(ghost) })).statusCode, 401);
});

test('rotas /owner recusam visitante e usuário comum', { skip }, async () => {
  const anon = await app.inject({ method: 'GET', url: '/owner/overview' });
  assert.ok([401, 403].includes(anon.statusCode), `anônimo: ${anon.statusCode}`);
  const common = await app.inject({ method: 'GET', url: '/owner/users', cookies: cookie(sign()) });
  assert.ok([401, 403].includes(common.statusCode), `comum: ${common.statusCode}`);
  const backups = await app.inject({ method: 'POST', url: '/owner/backups', cookies: cookie(sign()) });
  assert.ok([401, 403].includes(backups.statusCode), `backup: ${backups.statusCode}`);
});

test('postar sem whitelist ou sem login é recusado', { skip }, async () => {
  const anon = await app.inject({ method: 'POST', url: '/posts', payload: { body: 'oi' } });
  assert.equal(anon.statusCode, 401);
  // A coluna nasce com 1 (contas antigas liberadas); aqui simulamos quem ainda não passou pela whitelist
  await db.run('UPDATE users SET whitelisted = 0 WHERE id = ?', [userId]);
  const nonWl = await app.inject({ method: 'POST', url: '/posts', payload: { body: 'oi' }, cookies: cookie(sign()) });
  assert.equal(nonWl.statusCode, 403);
});

test('logout-all derruba sessões emitidas antes dele', { skip }, async () => {
  const old = sign(-100);
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', cookies: cookie(old) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/auth/logout-all', cookies: cookie(old) })).statusCode, 204);
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', cookies: cookie(old) })).statusCode, 401);
});

test('corpo acima do limite é recusado antes de chegar na rota', { skip }, async () => {
  const res = await app.inject({ method: 'POST', url: '/posts', cookies: cookie(sign()), payload: { body: 'x'.repeat(150_000) } });
  assert.equal(res.statusCode, 413);
});

test('rotas de escrita do perfil têm limite próprio (30/min) e respondem 429 depois', { skip }, async () => {
  const token = sign();
  let last = 0;
  for (let i = 0; i < 31; i++) {
    last = (await app.inject({ method: 'PUT', url: '/me/theme', payload: {}, cookies: cookie(token) })).statusCode;
  }
  assert.equal(last, 429);
});

test('rotas /owner exigem gestor mesmo com o caminho codificado (%6f = o)', { skip }, async () => {
  const urls = ['/%6fwner/overview', '/%6fwner/users', '/%6fwner/backups', '/%6fwner/audit', '/%6fwner/whitelist', '/%6fwner/badges', '/o%77ner/overview', '/owner/overview'];
  for (const url of urls) {
    for (const cookies of [undefined, cookie(sign())]) {
      const res = await app.inject({ method: 'GET', url, cookies });
      assert.ok([401, 403].includes(res.statusCode), `${url} ${cookies ? 'usuário comum' : 'anônimo'} => ${res.statusCode}`);
    }
  }
  const del = await app.inject({ method: 'DELETE', url: '/%6fwner/users/alguem' });
  assert.equal(del.statusCode, 401);
  const patch = await app.inject({ method: 'PATCH', url: '/%6fwner/users/alguem', payload: { role: 'fundador' } });
  assert.equal(patch.statusCode, 401);
});

test('IP do visitante vindo do Caddy separa o limite de cada pessoa, e só vale vindo do loopback', { skip }, async () => {
  const token = sign();
  const hit = (remoteAddress: string, clientIp?: string) =>
    app.inject({ method: 'PUT', url: '/me/valorant', payload: {}, cookies: cookie(token), remoteAddress, headers: clientIp ? { 'x-avenue-client-ip': clientIp } : {} });

  // Pessoa A, via Caddy (127.0.0.1), esgota o limite de 30/min
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await hit('127.0.0.1', '203.0.113.10')).statusCode;
  assert.equal(last, 429, 'A deveria estar limitada');

  // Pessoa B, pelo mesmo Caddy, não é afetada: antes todos dividiam o IP da Vercel
  assert.notEqual((await hit('127.0.0.1', '203.0.113.11')).statusCode, 429, 'B não pode herdar o limite de A');

  // Conexão de fora tentando escolher IP: o cabeçalho é ignorado e vale o IP real da conexão
  for (let i = 0; i < 31; i++) last = (await hit('198.51.100.9', '203.0.113.12')).statusCode;
  assert.equal(last, 429);
  assert.equal((await hit('198.51.100.9', '203.0.113.13')).statusCode, 429, 'trocar o cabeçalho não pode zerar o limite');
});
