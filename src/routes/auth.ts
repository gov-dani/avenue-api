import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { run } from '../db.js';
import { CODE_PATTERN, attachInvite } from '../progress.js';
import { env, isProd } from '../env.js';
import { COOKIE_NAME, requireUser, sessionCookieOptions } from '../auth.js';
import {
  authorizeUrl,
  devLoginEnabled,
  discordAccent,
  discordAvatarUrl,
  discordBannerUrl,
  discordEnabled,
  fetchDiscordLogin,
  autoJoinEnabled,
  joinGuild,
} from '../discord.js';
import { isWhitelisted, loginWithDiscord, toPrivate, type UserRow } from '../users.js';

const STATE_COOKIE = 'ag_oauth_state';
// Guarda para onde voltar depois do Discord (ex.: "Sincronizar" no painel)
const NEXT_COOKIE = 'ag_oauth_next';
// Código de convite de quem chegou por um link; só vale se a conta for criada nesta entrada
const INVITE_COOKIE = 'ag_invite';
const oauthCookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 600 } as const;
const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

const sameState = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export default async function authRoutes(app: FastifyInstance) {
  const fail = (reply: FastifyReply, code: string) =>
    reply.redirect(`${env.WEB_URL}/login?erro=${code}`);

  // Depois do login: perfil novo (ou ainda sem whitelist) vai para o painel, quem já tem link vai para o próprio perfil
  const startSession = (reply: FastifyReply, user: UserRow, created: boolean, back = false, to?: string) => {
    const token = app.jwt.sign({ id: user.id }, { expiresIn: '30d' });
    reply.setCookie(COOKIE_NAME, token, sessionCookieOptions(isProd));
    const dest = to ?? (back ? '/painel#discord' : created || !isWhitelisted(user) ? '/painel' : `/${user.username}`);
    return reply.redirect(`${env.WEB_URL}${dest}`);
  };

  // O site consulta isto a cada página antes do lançamento: só a conta de PREVIEW_ADMIN_DISCORD_ID passa da tela Em breve
  app.get('/auth/preview', { preHandler: requireUser, ...limit(240) }, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    if (req.currentUser!.discord_id !== env.PREVIEW_ADMIN_DISCORD_ID) return reply.code(403).send({ error: 'Sem acesso' });
    return { ok: true };
  });

  app.get('/auth/config', async () => ({ discord: discordEnabled, dev: devLoginEnabled, autoJoin: autoJoinEnabled }));

  app.get<{ Querystring: { next?: string; convite?: string } }>('/auth/discord', limit(20), async (req, reply) => {
    if (!discordEnabled) return fail(reply, 'indisponivel');

    const state = randomBytes(16).toString('hex');
    reply.setCookie(STATE_COOKIE, state, oauthCookie);
    // Só aceita o destino conhecido, nunca uma URL vinda da query
    if (req.query.next === 'painel') reply.setCookie(NEXT_COOKIE, 'painel', oauthCookie);
    // Botão "Acesso Admin" da tela Em breve: só a conta liberada em PREVIEW_ADMIN_DISCORD_ID entra
    if (req.query.next === 'preview') reply.setCookie(NEXT_COOKIE, 'preview', oauthCookie);
    const invite = (req.query.convite ?? '').toUpperCase();
    if (CODE_PATTERN.test(invite)) reply.setCookie(INVITE_COOKIE, invite, oauthCookie);
    return reply.redirect(authorizeUrl(state));
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/auth/discord/callback',
    limit(20),
    async (req, reply) => {
      const expected = req.cookies[STATE_COOKIE];
      const back = req.cookies[NEXT_COOKIE] === 'painel';
      const preview = req.cookies[NEXT_COOKIE] === 'preview';
      reply.clearCookie(STATE_COOKIE, { path: '/' });
      reply.clearCookie(NEXT_COOKIE, { path: '/' });
      const invite = req.cookies[INVITE_COOKIE] ?? '';
      reply.clearCookie(INVITE_COOKIE, { path: '/' });

      if (req.query.error) return fail(reply, 'cancelado');
      const { code, state } = req.query;
      if (!discordEnabled || !code || !state || !expected || !sameState(state, expected)) {
        return fail(reply, 'invalido');
      }

      try {
        const { user: d, accessToken, canJoin } = await fetchDiscordLogin(code);
        // Acesso Admin: outra conta não ganha sessão nem perfil por este caminho
        if (preview && d.id !== env.PREVIEW_ADMIN_DISCORD_ID) return reply.redirect(`${env.WEB_URL}/?acesso=negado`);
        const { user, created } = await loginWithDiscord({
          id: d.id,
          handle: d.username,
          displayName: d.global_name || d.username,
          avatarUrl: discordAvatarUrl(d),
          bannerUrl: discordBannerUrl(d),
          accent: discordAccent(d),
        });
        // Entra no servidor da Avenue sozinho; se o bot não conseguir, o login segue normal
        if (canJoin) void joinGuild(d.id, accessToken).then((added) => added && req.log.info(`${d.username} adicionado ao servidor do Discord`)).catch((err) => req.log.warn(err, 'não foi possível adicionar ao servidor do Discord'));
        if (created && invite) await attachInvite(user.id, invite).catch((err) => req.log.warn(err, 'não foi possível registrar o convite'));
        return startSession(reply, user, created, back && !created, preview ? '/' : undefined);
      } catch (err) {
        req.log.error(err, 'falha no login com Discord');
        return fail(reply, 'falha');
      }
    },
  );

  // Só em desenvolvimento e sem app Discord configurado: simula um login para testar o site
  app.get<{ Querystring: { name?: string; convite?: string } }>('/auth/dev-login', limit(20), async (req, reply) => {
    if (!devLoginEnabled) return reply.code(404).send({ error: 'Não encontrado' });

    const name = (req.query.name ?? '').trim().slice(0, 20) || 'dev';
    const { user, created } = await loginWithDiscord({
      id: `dev:${name.toLowerCase()}`,
      handle: name,
      displayName: name,
      avatarUrl: '',
      bannerUrl: '',
      accent: '',
    });
    const invite = (req.query.convite ?? '').toUpperCase();
    if (created && invite) await attachInvite(user.id, invite).catch(() => false);
    return startSession(reply, user, created);
  });

  // Encerra o login em todos os aparelhos (inclusive este: cai um login novo só para o aparelho atual)
  app.post('/auth/logout-all', { preHandler: requireUser, ...limit(5) }, async (req, reply) => {
    const user = req.currentUser!;
    // Hora do servidor da API (a mesma que carimba o token): o relógio do banco pode estar alguns segundos fora
    const cutoff = new Date().toISOString().slice(0, 19).replace('T', ' ');
    await run('UPDATE users SET sessions_valid_after = ? WHERE id = ?', [cutoff, user.id]);
    req.log.info({ userId: user.id }, 'sessões encerradas em todos os aparelhos');
    const token = app.jwt.sign({ id: user.id }, { expiresIn: '30d' });
    reply.setCookie(COOKIE_NAME, token, sessionCookieOptions(isProd));
    return reply.code(204).send();
  });

  app.post('/auth/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/auth/me', { preHandler: requireUser }, async (req) => toPrivate(req.currentUser!));
}
