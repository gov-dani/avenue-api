// Chamado pelo atualizar-vps.bat: garante no .env as variaveis novas que a API exige em producao.
// Hoje: DATA_ENCRYPTION_KEY (criptografia de tokens do TikTok e mensagens diretas).
// So cria quando falta ou esta vazia; nunca troca uma chave que ja existe (trocar tornaria os dados antigos ilegiveis).
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2] ?? '.env';
if (!existsSync(file)) {
  console.error(`[Avenue] ${file} nao existe.`);
  process.exit(1);
}

const text = readFileSync(file, 'utf8');
const eol = text.includes('\r\n') ? '\r\n' : '\n';
const m = text.match(/^[ \t]*DATA_ENCRYPTION_KEY[ \t]*=[ \t]*(.*?)[ \t\r]*$/im);
const current = m ? m[1].replace(/^["']|["']$/g, '') : '';

if (/^[0-9a-f]{64}$/i.test(current)) {
  console.log('[Avenue] DATA_ENCRYPTION_KEY ja esta configurada.');
  process.exit(0);
}
if (current) {
  console.error('[Avenue] DATA_ENCRYPTION_KEY existe no .env mas nao tem 64 caracteres hexadecimais. Corrija o valor e rode de novo.');
  process.exit(1);
}

const key = randomBytes(32).toString('hex');
copyFileSync(file, `${file}.antes-da-chave`);
if (m) {
  // linha existe e esta vazia: preenche no lugar
  writeFileSync(file, text.replace(/^([ \t]*DATA_ENCRYPTION_KEY[ \t]*=).*$/im, `$1${key}`));
} else {
  appendFileSync(file, `${text.endsWith('\n') || !text ? '' : eol}${eol}# Criada automaticamente pelo atualizar-vps.bat. Guarde uma copia: sem ela os dados criptografados nao podem ser lidos.${eol}DATA_ENCRYPTION_KEY=${key}${eol}`);
}
console.log('[Avenue] DATA_ENCRYPTION_KEY criada no .env (copia do .env anterior em .env.antes-da-chave).');
console.log('[Avenue] IMPORTANTE: guarde uma copia desta chave em local seguro.');
