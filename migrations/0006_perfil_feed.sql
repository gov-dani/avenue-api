-- Perfil v2: mostrar ou esconder o feed (últimas postagens) no perfil. Ligado por padrão.
ALTER TABLE user_profiles ADD COLUMN v2_show_feed TINYINT NOT NULL DEFAULT 1;
