import { z } from 'zod';

// Lê o .env da pasta da API, se existir. O que já veio definido no ambiente tem prioridade
try {
  process.loadEnvFile?.();
} catch {
  // sem .env: ficam os valores do ambiente e os padrões abaixo
}

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(4000),
    // Fora de produção a API só escuta na própria máquina; em produção ela fica atrás do proxy (nginx)
    HOST: z.string().default(process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me'),
    WEB_ORIGIN: z.string().default('http://localhost:3000'),
    // URL pública do site (para onde o usuário volta depois do login)
    WEB_URL: z.string().default('http://localhost:3000'),
    // MySQL (crie o banco antes, ex.: pelo HeidiSQL, com utf8mb4_unicode_ci)
    DB_HOST: z.string().default('127.0.0.1'),
    DB_PORT: z.coerce.number().default(3306),
    DB_USER: z.string().default('root'),
    DB_PASSWORD: z.string().default(''),
    DB_NAME: z.string().default('avenue'),
    // Onde ficam banners, fotos e músicas enviados pelos usuários
    // Backups do banco (.sql), um por dia; BACKUP_KEEP é quantos ficam guardados
    BACKUP_DIR: z.string().default('./data/backups'),
    // Caminho do mysqldump quando ele não está no PATH (comum no Windows)
    MYSQLDUMP_PATH: z.string().default('mysqldump'),
    BACKUP_KEEP: z.coerce.number().int().min(1).default(14),
    // Chave do Fivemanage (https://fivemanage.com): quando definida, as imagens enviadas vão para lá
    FIVEMANAGE_API_KEY: z.string().optional(),
    // Chave da HenrikDev (https://api.henrikdev.xyz/dashboard): puxa o rank do Valorant. Sem ela o perfil mostra só o Riot ID e o link do tracker.gg
    HENRIK_API_KEY: z.string().optional(),
    // Aplicativo da Twitch (https://dev.twitch.tv/console/apps): vincula canais e mostra "ao vivo". Sem os dois, a aba Twitch fica desligada
    TWITCH_CLIENT_ID: z.string().optional(),
    TWITCH_CLIENT_SECRET: z.string().optional(),
    // Aplicativo do TikTok (https://developers.tiktok.com/apps): vincula a conta por login e mostra o último vídeo. Sem os dois, a aba TikTok fica desligada
    TIKTOK_CLIENT_KEY: z.string().optional(),
    TIKTOK_CLIENT_SECRET: z.string().optional(),
    // Precisa estar cadastrada em Login Kit > Redirect URI, idêntica a esta
    TIKTOK_REDIRECT_URI: z.string().default('http://localhost:3000/api/me/tiktok/callback'),
    // Fotos e vídeos do feed: nome da conta no Cloudinary e um upload preset do tipo "unsigned". Sem os dois, o feed aceita só texto
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_UPLOAD_PRESET: z.string().optional(),
    UPLOAD_DIR: z.string().default('./data/uploads'),
    // Aplicativo OAuth2 criado em https://discord.com/developers/applications
    DISCORD_CLIENT_ID: z.string().optional(),
    DISCORD_CLIENT_SECRET: z.string().optional(),
    // Precisa estar cadastrada em OAuth2 > Redirects, idêntica a esta
    DISCORD_REDIRECT_URI: z.string().default('http://localhost:3000/api/auth/discord/callback'),
    // Bot que lê a presença (jogo atual) dos membros do servidor. Opcional: sem ele usa o Lanyard
    DISCORD_BOT_TOKEN: z.string().optional(),
    DISCORD_GUILD_ID: z.string().optional(),
    // Canal onde o bot registra cada entrega de XP/AV9coins por participação. Vazio no .env = sem log
    DISCORD_LOG_CHANNEL_ID: z.string().default('1585344348499873894'),
    // Canal onde o bot anuncia eventos abertos e times sorteados. Vazio = sem anúncio
    DISCORD_EVENTS_CHANNEL_ID: z.string().default(''),
    // Servidor onde o bot adiciona a pessoa sozinho ao entrar (escopo guilds.join). O bot precisa estar nele com a permissão "Criar convite"
    // Única conta do Discord que passa da tela "Em breve" antes do lançamento (botão Acesso Admin)
    PREVIEW_ADMIN_DISCORD_ID: z.string().regex(/^\d{15,25}$/).default('504882460106948619'),
    DISCORD_JOIN_GUILD_ID: z.string().regex(/^\d{15,25}$/).default('932455547431698442'),
    // Push: par de chaves VAPID (npx web-push generate-vapid-keys). Sem elas o push fica desligado
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().default('mailto:contato@avenue.local'),
    // Chave (64 caracteres hex) que criptografa tokens do TikTok e mensagens no banco. Gere com: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
    DATA_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'DATA_ENCRYPTION_KEY precisa ter 64 caracteres hexadecimais').optional(),
    // Quais proxies podem informar o IP real do visitante (X-Forwarded-For). Padrão: só proxies na própria máquina ou rede privada
    TRUST_PROXY: z.string().default('loopback,linklocal,uniquelocal'),
    // Atalho de login falso para testes: só liga com 1 E em desenvolvimento E sem Discord configurado
    ALLOW_DEV_LOGIN: z.enum(['0', '1']).default('0'),
    // Sentry: opcional, sem o DSN os erros só vão para o log
    SENTRY_DSN: z.string().optional(),
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.JWT_SECRET !== 'dev-only-secret-change-me', {
    message: 'JWT_SECRET precisa ser definido em produção',
    path: ['JWT_SECRET'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.DATA_ENCRYPTION_KEY, {
    message: 'DATA_ENCRYPTION_KEY é obrigatória em produção',
    path: ['DATA_ENCRYPTION_KEY'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.JWT_SECRET.length >= 32, {
    message: 'JWT_SECRET precisa ter 32 caracteres ou mais em produção',
    path: ['JWT_SECRET'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || (e.DISCORD_CLIENT_ID && e.DISCORD_CLIENT_SECRET), {
    message: 'DISCORD_CLIENT_ID e DISCORD_CLIENT_SECRET são obrigatórios em produção',
    path: ['DISCORD_CLIENT_ID'],
  });

export const env = schema.parse(process.env);
export const isProd = env.NODE_ENV === 'production';
