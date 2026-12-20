import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from './env.js';

// Criptografia de dados sensíveis guardados no banco (tokens do TikTok, mensagens diretas).
// AES-256-GCM: além de esconder o texto, detecta qualquer alteração. Formato: enc:v1:<iv>.<tag>.<texto> (base64url).
const PREFIX = 'enc:v1:';

function loadKey(): Buffer {
  if (env.DATA_ENCRYPTION_KEY) return Buffer.from(env.DATA_ENCRYPTION_KEY, 'hex');
  // Sem chave própria (só em desenvolvimento): deriva uma do JWT_SECRET
  return Buffer.from(hkdfSync('sha256', env.JWT_SECRET, 'avenue-data', 'aes-256-gcm', 32));
}

const key = loadKey();

export const isSealed = (value: string) => value.startsWith(PREFIX);

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `${PREFIX}${[iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.')}`;
}

/** Abre um texto selado. Texto antigo (sem prefixo, de antes da criptografia) volta como está. */
export function open(value: string): string {
  if (!isSealed(value)) return value;
  const [iv, tag, data] = value.slice(PREFIX.length).split('.').map((p) => Buffer.from(p ?? '', 'base64url'));
  if (!iv || !tag || !data) throw new Error('texto criptografado corrompido');
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}
