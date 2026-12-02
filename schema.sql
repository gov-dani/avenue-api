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
