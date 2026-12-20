import type { FastifyReply, FastifyRequest } from 'fastify';
import { queryOne } from './db.js';
import { sessionRevoked } from './session.js';
import { canManage, findById, isWhitelisted, type UserRow } from './users.js';

export const COOKIE_NAME = 'ag_session';
const THIRTY_DAYS = 60 * 60 * 24 * 30;

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { id: number };
    user: { id: number };
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    currentUser?: UserRow;
  }
}

export function sessionCookieOptions(secure: boolean) {
  return { path: '/', httpOnly: true, sameSite: 'lax' as const, secure, maxAge: THIRTY_DAYS };
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  try {
    await req.jwtVerify({ onlyCookie: true });
  } catch {
    return reply.code(401).send({ error: 'Não autenticado' });
  }
  const user = await findById(req.user.id);
  if (!user) return reply.code(401).send({ error: 'Sessão inválida' });
  if (sessionRevoked((req.user as { iat?: number }).iat, user.sessions_valid_after)) {
    reply.clearCookie(COOKIE_NAME, { path: '/' });
    return reply.code(401).send({ error: 'Sessão encerrada. Entre de novo.' });
  }
  req.currentUser = user;
}

/** Quem está vendo, se houver sessão válida (só cookie, nunca cabeçalho). Visitante e sessão revogada viram null. */
export async function optionalSessionId(req: FastifyRequest): Promise<number | null> {
  const token = await req.jwtVerify<{ id: number; iat?: number }>({ onlyCookie: true }).catch(() => null);
  if (!token) return null;
  const row = await queryOne<{ sessions_valid_after: string | null }>('SELECT sessions_valid_after FROM users WHERE id = ?', [token.id]);
  return row && !sessionRevoked(token.iat, row.sessions_valid_after) ? token.id : null;
}

export async function optionalUser(req: FastifyRequest): Promise<UserRow | undefined> {
  const id = await optionalSessionId(req);
  return id ? await findById(id) : undefined;
}

/** Logado e já aprovado na whitelist: só quem passou por ela edita perfil ou envia arquivos. */
export async function requireWhitelisted(req: FastifyRequest, reply: FastifyReply) {
  const denied = await requireUser(req, reply);
  if (denied) return denied;
  if (!isWhitelisted(req.currentUser!)) return reply.code(403).send({ error: 'Peça a whitelist para liberar seu perfil' });
}

export async function requireManager(req: FastifyRequest, reply: FastifyReply) {
  const denied = await requireUser(req, reply);
  if (denied) return denied;
  if (!canManage(req.currentUser!)) return reply.code(403).send({ error: 'Sem permissão' });
}
