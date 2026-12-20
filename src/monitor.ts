import type { FastifyBaseLogger } from 'fastify';
import { env } from './env.js';

type SentryModule = typeof import('@sentry/node');
let sentry: SentryModule | null = null;

/** Liga o Sentry só se houver DSN. Sem ele, erros vão apenas para o log estruturado. */
export async function initMonitoring(log: FastifyBaseLogger) {
  if (env.SENTRY_DSN) {
    sentry = await import('@sentry/node');
    sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV, tracesSampleRate: 0 });
    log.info('Sentry ligado');
  }
  // Último recurso: registra e, se for exceção sem tratamento, deixa o processo cair para o supervisor reiniciar
  process.on('unhandledRejection', (reason) => {
    log.error({ err: reason }, 'promessa rejeitada sem tratamento');
    report(reason, { origem: 'unhandledRejection' });
  });
  process.on('uncaughtException', (err) => {
    log.fatal({ err }, 'exceção sem tratamento');
    report(err, { origem: 'uncaughtException' });
    void (sentry?.flush(2000) ?? Promise.resolve()).finally(() => process.exit(1));
  });
}

export function report(err: unknown, extra: Record<string, unknown> = {}) {
  sentry?.withScope((scope) => {
    scope.setContext('avenue', extra);
    sentry!.captureException(err);
  });
}

/** O que o usuário vê: 5xx nunca vaza detalhe interno; 4xx do framework ganham texto em português. */
export function publicError(statusCode: number, message: string, reqId: string): { error: string; requestId?: string } {
  if (statusCode >= 500) return { error: 'Algo deu errado do nosso lado. Tente de novo em instantes.', requestId: reqId };
  if (statusCode === 429) return { error: 'Muitas tentativas. Espere um pouco e tente de novo.' };
  if (statusCode === 413) return { error: 'O envio é grande demais.' };
  if (statusCode === 415) return { error: 'Formato de envio não aceito.' };
  return { error: message };
}

/** Texto vindo do navegador: sem quebras de linha (para não forjar linhas no log) e com tamanho limitado. */
export const clean = (value: unknown, max = 500) =>
  typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').slice(0, max) : '';
