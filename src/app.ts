import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { edgeClientIp } from './edge-ip.js';
import { env, isProd } from './env.js';
import { COOKIE_NAME } from './auth.js';
import { queryOne } from './db.js';
import { initMonitoring, publicError, report } from './monitor.js';
import clientErrorRoutes from './routes/client-errors.js';
import authRoutes from './routes/auth.js';
import communityRoutes from './routes/community.js';
import contentRoutes from './routes/content.js';
import eventRoutes from './routes/events.js';
import factionRoutes from './routes/faction.js';
import managementRoutes from './routes/management/index.js';
import mediaRoutes from './routes/media.js';
import postRoutes from './routes/posts.js';
import profileRoutes from './routes/profiles.js';
import progressRoutes from './routes/progress.js';
import statusRoutes from './routes/status.js';
import shopRoutes from './routes/shop.js';
import socialRoutes from './routes/social.js';
import robloxRoutes from './routes/roblox.js';
import tiktokRoutes from './routes/tiktok.js';
import twitchRoutes from './routes/twitch.js';
import valorantRoutes from './routes/valorant.js';
import v2Routes from './routes/v2.js';
import whitelistRoutes from './routes/whitelist.js';

/** Monta a API com todas as rotas, sem abrir porta nem ligar jobs: os testes usam isto com app.inject. */
export async function buildApp() {
  const app = Fastify({
    // Log em JSON, uma linha por evento. Cookie de sessão e cabeçalhos de autorização nunca entram no log.
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'], censor: '[oculto]' },
    },
    trustProxy: env.TRUST_PROXY.split(',').map((s) => s.trim()).filter(Boolean),
    bodyLimit: 100_000,
    requestIdHeader: 'x-request-id',
    requestIdLogLabel: 'reqId',
  });

  await initMonitoring(app.log);

  // IP real do visitante vindo do site pelo Caddy (ver edge-ip.ts). Precisa rodar antes do rate-limit, que lê req.ip.
  app.addHook('onRequest', async (req) => {
    const ip = edgeClientIp(req.headers['x-avenue-client-ip'], req.socket.remoteAddress);
    if (ip) req.headers['x-forwarded-for'] = ip;
    delete req.headers['x-avenue-client-ip'];
  });

  // Quem recebe um erro pode citar este código e a gente acha a linha exata no log
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Request-Id', req.id);
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      req.log.error({ err, userId: (req.user as { id?: number } | undefined)?.id }, 'erro na requisição');
      report(err, { reqId: req.id, url: req.url, method: req.method });
    } else {
      req.log.info({ status, msg: err.message }, 'requisição recusada');
    }
    return reply.code(status).send(publicError(status, err.message, req.id));
  });

  await app.register(cors, {
    origin: env.WEB_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.register(cookie);
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    cookie: { cookieName: COOKIE_NAME, signed: false },
  });
  await app.register(rateLimit, { global: true, max: 120, timeWindow: '1 minute' });

  // A API só devolve JSON/mídia: cabeçalhos que travam o que o navegador poderia fazer com ela
  app.addHook('onSend', async (_req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    if (isProd) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/health', async (_req, reply) => {
    try {
      await queryOne('SELECT 1');
      return { ok: true, db: true };
    } catch {
      return reply.code(503).send({ ok: false, db: false });
    }
  });

  await app.register(authRoutes);
  await app.register(profileRoutes);
  await app.register(postRoutes);
  await app.register(socialRoutes);
  await app.register(statusRoutes);
  await app.register(clientErrorRoutes);
  await app.register(robloxRoutes);
  await app.register(twitchRoutes);
  await app.register(tiktokRoutes);
  await app.register(valorantRoutes);
  await app.register(v2Routes);
  await app.register(eventRoutes);
  await app.register(contentRoutes);
  await app.register(whitelistRoutes);
  await app.register(mediaRoutes);
  await app.register(factionRoutes);
  await app.register(progressRoutes);
  await app.register(shopRoutes);
  await app.register(communityRoutes);
  await app.register(managementRoutes);

  return app;
}
