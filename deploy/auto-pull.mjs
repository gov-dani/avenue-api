// Vigia o GitHub a cada 30 segundos. Se o main tiver commit novo, baixa e aplica (instala, compila, reinicia a API).
// Roda sob o pm2 com o nome "avenue-autopull" (o atualizar-vps.bat liga isso sozinho).
// Mais de um commit de uma vez vira uma atualizacao so. Se uma atualizacao falhar, nao fica tentando
// o mesmo commit de novo: so tenta outra vez quando chegar um commit diferente.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const INTERVAL_MS = 30_000;
const BRANCH = 'main';
const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '..');
const self = fileURLToPath(import.meta.url);
const selfAtStart = readFileSync(self, 'utf8');

const log = (m) => console.log(`${new Date().toISOString()} [autopull] ${m}`);
const git = (...args) => execFileSync('git', args, { cwd: appDir, encoding: 'utf8', timeout: 60_000, windowsHide: true }).trim();

let failedSha = '';
let busy = false;

async function check() {
  if (busy) return;
  busy = true;
  try {
    git('fetch', '--quiet', 'origin', BRANCH);
    const local = git('rev-parse', 'HEAD');
    const remote = git('rev-parse', `origin/${BRANCH}`);
    if (local === remote || remote === failedSha) return;

    log(`commit novo ${remote.slice(0, 7)} (atual ${local.slice(0, 7)}): aplicando`);
    git('reset', '--hard', `origin/${BRANCH}`);

    // Roda uma COPIA do atualizar-vps.bat: ele mesmo faz git reset e nao pode sobrescrever o arquivo que esta executando
    const copy = join(tmpdir(), 'avenue-deploy.bat');
    copyFileSync(join(here, 'atualizar-vps.bat'), copy);
    const r = spawnSync('cmd.exe', ['/d', '/c', copy, '/nopause'], {
      cwd: appDir,
      env: { ...process.env, AVENUE_APP_DIR: appDir, AVENUE_NO_AUTOPULL_START: '1' },
      encoding: 'utf8',
      timeout: 15 * 60_000,
      windowsHide: true,
    });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-25).join('\n');
    if (r.status === 0) {
      log(`atualizado para ${remote.slice(0, 7)}`);
      failedSha = '';
    } else {
      failedSha = remote;
      log(`FALHOU (codigo ${r.status}) em ${remote.slice(0, 7)}. Nao tento de novo ate chegar outro commit. Ultimas linhas:\n${out}`);
    }

    // Este proprio arquivo mudou: sai, e o pm2 sobe de novo ja com a versao nova
    if (readFileSync(self, 'utf8') !== selfAtStart) {
      log('auto-pull.mjs mudou: reiniciando o vigia');
      process.exit(0);
    }
  } catch (e) {
    log(`erro ao conferir o GitHub: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
  } finally {
    busy = false;
  }
}

log(`vigiando ${appDir} a cada ${INTERVAL_MS / 1000}s`);
check();
setInterval(check, INTERVAL_MS);
