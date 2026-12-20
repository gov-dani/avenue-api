-- Avenue: banco e tabelas. Rode no HeidiSQL (Arquivo > Carregar arquivo SQL, depois F9).
-- A API roda a parte abaixo de "@tables" sozinha ao subir (tudo com IF NOT EXISTS),
-- então só é preciso criar o banco; as tabelas são opcionais aqui.
--
-- Organização: cada assunto na sua tabela, todas ligadas a `users` por user_id.
--   users            identidade e cargo
--   user_profiles    o que a pessoa edita no perfil
--   user_discord     dados vindos da conta do Discord + o que sincronizar
--   user_links       links do perfil
--   user_roblox      conta do Roblox vinculada (verificada pela bio)
--   user_valorant    Riot ID do Valorant e rank
--   user_twitch      canal da Twitch vinculado (verificado pela bio do canal)
--   user_tiktok      conta do TikTok vinculada por login (mostra o último vídeo)
--   user_games       jogos
--   user_gear        equipamentos do setup
--   user_badges      badges concedidas pela liderança
--   badge_defs       badges criadas no /management
--   audit_log        histórico das ações feitas no /management
--   whitelist_requests  pedidos de link (@usuário) aguardando aprovação
--   profile_views    quem já contou como visualização

CREATE DATABASE IF NOT EXISTS avenue CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE avenue;

-- @tables

-- Identidade e cargo
CREATE TABLE IF NOT EXISTS users (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  discord_id VARCHAR(64)  NOT NULL UNIQUE,
  username   VARCHAR(32)  NOT NULL UNIQUE,
  role       VARCHAR(20)  NOT NULL DEFAULT 'visitante',
  views      INT          NOT NULL DEFAULT 0,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- O que a pessoa edita no perfil
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id           INT UNSIGNED NOT NULL PRIMARY KEY,
  display_name      VARCHAR(100) NOT NULL,
  bio               VARCHAR(500) NOT NULL DEFAULT '',
  avatar_url        VARCHAR(500) NOT NULL DEFAULT '',
  banner_url        VARCHAR(500) NOT NULL DEFAULT '',
  discord           VARCHAR(150) NOT NULL DEFAULT '',
  music_url         VARCHAR(500) NOT NULL DEFAULT '',
  music_title       VARCHAR(100) NOT NULL DEFAULT '',
  avatar_decoration VARCHAR(64)  NOT NULL DEFAULT '',
  name_style        VARCHAR(24)  NOT NULL DEFAULT '',
  name_font         VARCHAR(24)  NOT NULL DEFAULT '',
  show_activity     TINYINT      NOT NULL DEFAULT 1,
  show_views        TINYINT      NOT NULL DEFAULT 1,
  link_layout       VARCHAR(10)  NOT NULL DEFAULT 'list',
  location          VARCHAR(80)  NOT NULL DEFAULT '',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bancos criados antes de show_views (o erro de coluna repetida é ignorado ao subir)
ALTER TABLE user_profiles ADD COLUMN show_views TINYINT NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN link_layout VARCHAR(10) NOT NULL DEFAULT 'list';
ALTER TABLE user_profiles ADD COLUMN location VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE user_profiles ADD COLUMN name_style VARCHAR(24) NOT NULL DEFAULT '';
ALTER TABLE user_profiles ADD COLUMN name_font VARCHAR(24) NOT NULL DEFAULT '';

-- Tela de entrada ("click to enter...") antes de abrir o perfil
ALTER TABLE user_profiles ADD COLUMN gate_enabled TINYINT NOT NULL DEFAULT 0;
ALTER TABLE user_profiles ADD COLUMN gate_text VARCHAR(60) NOT NULL DEFAULT 'click to enter...';
ALTER TABLE user_profiles ADD COLUMN gate_effects VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE user_profiles ADD COLUMN gate_color VARCHAR(7) NOT NULL DEFAULT '#ffffff';
ALTER TABLE user_profiles ADD COLUMN gate_bg VARCHAR(7) NOT NULL DEFAULT '#000000';

-- Cor do perfil: só muda quem um owner liberou (users.theme_allowed) ou está liberado por Discord ID no código
ALTER TABLE user_profiles ADD COLUMN theme VARCHAR(16) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN theme_allowed TINYINT NOT NULL DEFAULT 0;

-- Decoração de Natal (neve e luzes) opcional no perfil
ALTER TABLE user_profiles ADD COLUMN xmas TINYINT NOT NULL DEFAULT 0;

-- Dados vindos do Discord e o que do perfil acompanha a conta
CREATE TABLE IF NOT EXISTS user_discord (
  user_id       INT UNSIGNED NOT NULL PRIMARY KEY,
  handle        VARCHAR(100) NOT NULL DEFAULT '',
  name          VARCHAR(100) NOT NULL DEFAULT '',
  avatar_url    VARCHAR(500) NOT NULL DEFAULT '',
  banner_url    VARCHAR(500) NOT NULL DEFAULT '',
  accent        VARCHAR(32)  NOT NULL DEFAULT '',
  synced_at     DATETIME     NULL,
  sync_avatar   TINYINT      NOT NULL DEFAULT 1,
  sync_banner   TINYINT      NOT NULL DEFAULT 1,
  sync_name     TINYINT      NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Links do perfil (sort_order = posição na lista)
CREATE TABLE IF NOT EXISTS user_links (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  label      VARCHAR(40)  NOT NULL,
  url        VARCHAR(500) NOT NULL,
  INDEX idx_user_links_user (user_id, sort_order),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conta do Roblox vinculada. roblox_id só é preenchido depois que a pessoa prova que a conta é dela
-- (código colado na bio do Roblox). Enquanto isso, o pedido fica em pending_*
CREATE TABLE IF NOT EXISTS user_roblox (
  user_id          INT UNSIGNED NOT NULL PRIMARY KEY,
  roblox_id        VARCHAR(20)  NULL UNIQUE,
  username         VARCHAR(32)  NOT NULL DEFAULT '',
  display_name     VARCHAR(64)  NOT NULL DEFAULT '',
  avatar_url       VARCHAR(500) NOT NULL DEFAULT '',
  friends          INT          NOT NULL DEFAULT 0,
  followers        INT          NOT NULL DEFAULT 0,
  account_created  VARCHAR(30)  NOT NULL DEFAULT '',
  synced_at        DATETIME     NULL,
  pending_id       VARCHAR(20)  NULL,
  pending_username VARCHAR(32)  NOT NULL DEFAULT '',
  pending_code     VARCHAR(24)  NOT NULL DEFAULT '',
  pending_at       DATETIME     NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Riot ID do Valorant informado pela pessoa (o Riot não permite provar que a conta é dela).
-- Rank e nível vêm da HenrikDev quando há chave configurada
CREATE TABLE IF NOT EXISTS user_valorant (
  user_id      INT UNSIGNED NOT NULL PRIMARY KEY,
  name         VARCHAR(32)  NOT NULL,
  tag          VARCHAR(8)   NOT NULL,
  region       VARCHAR(8)   NOT NULL DEFAULT '',
  level        INT          NOT NULL DEFAULT 0,
  card_url     VARCHAR(500) NOT NULL DEFAULT '',
  tier         VARCHAR(30)  NOT NULL DEFAULT '',
  tier_id      INT          NOT NULL DEFAULT 0,
  rr           INT          NOT NULL DEFAULT 0,
  peak_tier    VARCHAR(30)  NOT NULL DEFAULT '',
  peak_tier_id INT          NOT NULL DEFAULT 0,
  synced_at    DATETIME     NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Canal da Twitch vinculado. twitch_id só é preenchido depois que a pessoa prova que o canal é dela
-- (código colado na bio do canal). Enquanto isso, o pedido fica em pending_*
CREATE TABLE IF NOT EXISTS user_twitch (
  user_id          INT UNSIGNED NOT NULL PRIMARY KEY,
  twitch_id        VARCHAR(20)  NULL UNIQUE,
  login            VARCHAR(32)  NOT NULL DEFAULT '',
  display_name     VARCHAR(64)  NOT NULL DEFAULT '',
  avatar_url       VARCHAR(500) NOT NULL DEFAULT '',
  broadcaster_type VARCHAR(12)  NOT NULL DEFAULT '',
  account_created  VARCHAR(30)  NOT NULL DEFAULT '',
  synced_at        DATETIME     NULL,
  pending_id       VARCHAR(20)  NULL,
  pending_login    VARCHAR(32)  NOT NULL DEFAULT '',
  pending_code     VARCHAR(24)  NOT NULL DEFAULT '',
  pending_at       DATETIME     NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- TikTok (vinculado por login; os tokens nunca saem da API)
CREATE TABLE IF NOT EXISTS user_tiktok (
  user_id            INT UNSIGNED NOT NULL PRIMARY KEY,
  open_id            VARCHAR(80)  NOT NULL UNIQUE,
  username           VARCHAR(64)  NOT NULL DEFAULT '',
  display_name       VARCHAR(100) NOT NULL DEFAULT '',
  access_token       VARCHAR(1000) NOT NULL,
  refresh_token      VARCHAR(1000) NOT NULL,
  access_expires_at  DATETIME     NOT NULL,
  refresh_expires_at DATETIME     NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jogos
CREATE TABLE IF NOT EXISTS user_games (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  name       VARCHAR(60)  NOT NULL,
  detail     VARCHAR(60)  NOT NULL DEFAULT '',
  INDEX idx_user_games_user (user_id, sort_order),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Equipamentos do setup
CREATE TABLE IF NOT EXISTS user_gear (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  category   VARCHAR(30)  NOT NULL,
  name       VARCHAR(80)  NOT NULL,
  INDEX idx_user_gear_user (user_id, sort_order),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Foto opcional do periférico (link do Imgur, do Discord...)
ALTER TABLE user_gear ADD COLUMN image_url VARCHAR(500) NOT NULL DEFAULT '';

-- Badges concedidas à mão pela liderança (girls, parceiro, vip, campeao)
CREATE TABLE IF NOT EXISTS user_badges (
  user_id INT UNSIGNED NOT NULL,
  badge   VARCHAR(20)  NOT NULL,
  PRIMARY KEY (user_id, badge),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem já contou como visualização de cada perfil (impede recontar a cada reload)
CREATE TABLE IF NOT EXISTS profile_views (
  user_id   INT UNSIGNED NOT NULL,
  visitor   VARCHAR(64)  NOT NULL,
  viewed_at BIGINT       NOT NULL,
  PRIMARY KEY (user_id, visitor),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Para contar rápido as visitas novas da última hora (teto por perfil)
ALTER TABLE profile_views ADD INDEX idx_profile_views_recent (user_id, viewed_at);

-- Badges criadas pelo dono em /management (as de fábrica ficam no código)
CREATE TABLE IF NOT EXISTS badge_defs (
  badge_key   VARCHAR(20)  NOT NULL PRIMARY KEY,
  label       VARCHAR(40)  NOT NULL,
  description VARCHAR(120) NOT NULL DEFAULT '',
  color       VARCHAR(7)   NOT NULL DEFAULT '#22c55e',
  icon        VARCHAR(48)  NOT NULL DEFAULT 'star',
  icon_svg    TEXT         NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bancos criados antes dos ícones do allsvgicons (o erro de coluna repetida é ignorado ao subir)
ALTER TABLE badge_defs MODIFY icon VARCHAR(48) NOT NULL DEFAULT 'star';
ALTER TABLE badge_defs ADD COLUMN icon_svg TEXT NULL;

-- Badges temporárias: mode = manual | signup (quem criar conta até `until`) | everyone (todos até `until`) | people (X dias a quem receber)
ALTER TABLE badge_defs ADD COLUMN mode VARCHAR(10) NOT NULL DEFAULT 'manual';
ALTER TABLE badge_defs ADD COLUMN `until` DATETIME NULL;
ALTER TABLE badge_defs ADD COLUMN days INT NULL;
ALTER TABLE user_badges ADD COLUMN expires_at DATETIME NULL;

-- Histórico do que foi feito em /management
CREATE TABLE IF NOT EXISTS audit_log (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor      VARCHAR(32)  NOT NULL,
  action     VARCHAR(40)  NOT NULL,
  target     VARCHAR(64)  NOT NULL DEFAULT '',
  detail     VARCHAR(300) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem pode ter perfil público. Linhas que já existiam ficam liberadas (DEFAULT 1);
-- contas novas entram com 0 e dependem do pedido aprovado em /management
ALTER TABLE users ADD COLUMN whitelisted TINYINT NOT NULL DEFAULT 1;

-- Pedidos de whitelist: o @usuário desejado e a decisão da gestão (status: pending, approved, rejected)
CREATE TABLE IF NOT EXISTS whitelist_requests (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED NOT NULL,
  username    VARCHAR(32)  NOT NULL,
  message     VARCHAR(300) NOT NULL DEFAULT '',
  status      VARCHAR(10)  NOT NULL DEFAULT 'pending',
  reason      VARCHAR(300) NOT NULL DEFAULT '',
  reviewed_by VARCHAR(32)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME     NULL,
  INDEX idx_whitelist_status (status, created_at),
  INDEX idx_whitelist_user (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Perfil v2 (liberado só para quem está em V2_DISCORD_IDS): fotos, mapa e bilhetes.
-- Coordenadas do mapa, achadas a partir do texto de `location`
ALTER TABLE user_profiles ADD COLUMN lat DECIMAL(9,6) NULL;
ALTER TABLE user_profiles ADD COLUMN lng DECIMAL(9,6) NULL;

-- Galeria de fotos do perfil
CREATE TABLE IF NOT EXISTS user_photos (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  url        VARCHAR(500) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_photos_user (user_id, sort_order),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Curtidas nas fotos: uma por visitante (conta ou IP, em hash)
CREATE TABLE IF NOT EXISTS photo_likes (
  photo_id INT UNSIGNED NOT NULL,
  visitor  VARCHAR(64)  NOT NULL,
  PRIMARY KEY (photo_id, visitor),
  FOREIGN KEY (photo_id) REFERENCES user_photos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bilhetes: recados que quem está logado deixa no perfil de outra pessoa
CREATE TABLE IF NOT EXISTS profile_notes (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  profile_id INT UNSIGNED NOT NULL,
  author_id  INT UNSIGNED NOT NULL,
  body       VARCHAR(280) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_profile_notes_profile (profile_id, id),
  FOREIGN KEY (profile_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Organização do perfil v2: quais seções aparecem e o formato da grade de fotos
ALTER TABLE user_profiles ADD COLUMN v2_show_photos TINYINT NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN v2_show_map TINYINT NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN v2_show_notes TINYINT NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN v2_show_level TINYINT NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN v2_layout VARCHAR(8) NOT NULL DEFAULT 'tall';

-- Foto escondida: continua guardada, mas some do perfil público
ALTER TABLE user_photos ADD COLUMN hidden TINYINT NOT NULL DEFAULT 0;

-- Inscrições em eventos (o evento em si vive no site; aqui fica só quem se inscreveu)
CREATE TABLE IF NOT EXISTS event_signups (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_slug VARCHAR(60)  NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  team_name  VARCHAR(40)  NOT NULL DEFAULT '',
  game_nick  VARCHAR(40)  NOT NULL DEFAULT '',
  contact    VARCHAR(80)  NOT NULL DEFAULT '',
  notes      VARCHAR(300) NOT NULL DEFAULT '',
  status     VARCHAR(10)  NOT NULL DEFAULT 'pending',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_signup (event_slug, user_id),
  INDEX idx_signup_event (event_slug, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Eventos e comunicados do site, editados em /owner. kind = 'event' ou 'announcement'; data = o conteúdo em JSON
CREATE TABLE IF NOT EXISTS site_content (
  kind       VARCHAR(16)  NOT NULL,
  slug       VARCHAR(60)  NOT NULL,
  data       MEDIUMTEXT   NOT NULL,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (kind, slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feed (/feed): posts e respostas (parent_id). media = JSON [{type, url}], arquivos hospedados no Cloudinary
CREATE TABLE IF NOT EXISTS posts (
  id         INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED  NOT NULL,
  parent_id  INT UNSIGNED  NULL,
  body       VARCHAR(500)  NOT NULL DEFAULT '',
  media      TEXT          NOT NULL,
  created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_posts_feed (parent_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES posts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS post_likes (
  post_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feed: quem segue quem, quando cada curtida foi dada e até onde a pessoa já viu as notificações
CREATE TABLE IF NOT EXISTS user_follows (
  follower_id INT UNSIGNED NOT NULL,
  followed_id INT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (follower_id, followed_id),
  INDEX idx_follows_followed (followed_id, created_at),
  FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (followed_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE post_likes ADD COLUMN created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS feed_seen (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  seen_at DATETIME     NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Comentários nas fotos da galeria
CREATE TABLE IF NOT EXISTS photo_comments (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  photo_id   INT UNSIGNED NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  body       VARCHAR(300) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_photo_comments (photo_id, id),
  FOREIGN KEY (photo_id) REFERENCES user_photos(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notificações do site inteiro (o feed continua montando as dele na hora)
CREATE TABLE IF NOT EXISTS notifications (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  kind       VARCHAR(20)  NOT NULL,
  actor_id   INT UNSIGNED NULL,
  text       VARCHAR(200) NOT NULL DEFAULT '',
  link       VARCHAR(200) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at    DATETIME     NULL,
  INDEX idx_notifications_user (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Mensagens diretas e bloqueios
CREATE TABLE IF NOT EXISTS dm_messages (
  id           INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sender_id    INT UNSIGNED  NOT NULL,
  recipient_id INT UNSIGNED  NOT NULL,
  body         VARCHAR(1000) NOT NULL,
  created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at      DATETIME      NULL,
  INDEX idx_dm_pair (sender_id, recipient_id, id),
  INDEX idx_dm_inbox (recipient_id, read_at),
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id INT UNSIGNED NOT NULL,
  blocked_id INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id),
  FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conquistas automáticas: ganhas por regra, nunca à mão
CREATE TABLE IF NOT EXISTS user_achievements (
  user_id    INT UNSIGNED NOT NULL,
  achievement VARCHAR(30) NOT NULL,
  earned_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, achievement),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Push: um registro por navegador/celular que aceitou receber avisos
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  endpoint   VARCHAR(512) NOT NULL,
  p256dh     VARCHAR(200) NOT NULL,
  auth       VARCHAR(100) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_push_endpoint (endpoint),
  INDEX idx_push_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Mensagens ficam criptografadas no banco (o texto selado é maior que o original)
ALTER TABLE dm_messages MODIFY body TEXT NOT NULL;

-- "Sair de todos os aparelhos": logins emitidos antes desta data deixam de valer
ALTER TABLE users ADD COLUMN sessions_valid_after DATETIME NULL;

-- Progressão: cada ganho de XP é uma linha. O trio (user_id, kind, ref) impede ganhar duas vezes pelo mesmo motivo.
-- O XP total é a soma da pessoa; o elo (Ferro a Radiante) sai dele no código.
CREATE TABLE IF NOT EXISTS xp_log (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  kind       VARCHAR(20)  NOT NULL,
  ref        VARCHAR(60)  NOT NULL DEFAULT '',
  amount     INT          NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_xp (user_id, kind, ref),
  INDEX idx_xp_recent (created_at, user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sequência diária: um dia (horário de Brasília) por linha
CREATE TABLE IF NOT EXISTS user_checkins (
  user_id INT UNSIGNED NOT NULL,
  day     DATE         NOT NULL,
  PRIMARY KEY (user_id, day),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Convites: cada pessoa tem um código; invites guarda quem chegou por qual convite
CREATE TABLE IF NOT EXISTS invite_codes (
  user_id    INT UNSIGNED NOT NULL PRIMARY KEY,
  code       VARCHAR(12)  NOT NULL UNIQUE,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invites (
  invitee_id  INT UNSIGNED NOT NULL PRIMARY KEY,
  inviter_id  INT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  rewarded_at DATETIME     NULL,
  INDEX idx_invites_inviter (inviter_id, created_at),
  FOREIGN KEY (invitee_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (inviter_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Votação da comunidade. kind = creator_week (automática, uma por semana) ou custom (criada em /management).
-- period é a segunda-feira da semana da votação automática; fica NULL nas criadas à mão
CREATE TABLE IF NOT EXISTS polls (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind        VARCHAR(16)  NOT NULL,
  period      VARCHAR(10)  NULL,
  title       VARCHAR(120) NOT NULL,
  description VARCHAR(300) NOT NULL DEFAULT '',
  opens_at    DATETIME     NOT NULL,
  closes_at   DATETIME     NOT NULL,
  finalized   TINYINT      NOT NULL DEFAULT 0,
  created_by  VARCHAR(32)  NOT NULL DEFAULT '',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_poll_period (kind, period),
  INDEX idx_polls_close (finalized, closes_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Uma opção pode apontar para uma pessoa (user_id) ou para um evento (event_slug)
CREATE TABLE IF NOT EXISTS poll_options (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  poll_id    INT UNSIGNED NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  label      VARCHAR(80)  NOT NULL,
  user_id    INT UNSIGNED NULL,
  event_slug VARCHAR(60)  NULL,
  INDEX idx_poll_options (poll_id, sort_order),
  FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id    INT UNSIGNED NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  option_id  INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (poll_id, user_id),
  INDEX idx_poll_votes_option (option_id),
  FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
  FOREIGN KEY (option_id) REFERENCES poll_options(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hall da fama: vencedores das votações, criadores do mês e campeões de evento (estes entram à mão pela gestão).
-- kind = creator_week, creator_month, event ou custom. winner_name guarda o nome quando o vencedor é um time ou a conta sumiu
CREATE TABLE IF NOT EXISTS hall_of_fame (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind        VARCHAR(16)  NOT NULL,
  period      VARCHAR(10)  NULL,
  user_id     INT UNSIGNED NULL,
  winner_name VARCHAR(60)  NOT NULL DEFAULT '',
  title       VARCHAR(100) NOT NULL,
  detail      VARCHAR(300) NOT NULL DEFAULT '',
  happened_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by  VARCHAR(32)  NOT NULL DEFAULT '',
  UNIQUE KEY uq_hall_period (kind, period),
  INDEX idx_hall_when (happened_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
