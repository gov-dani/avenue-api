-- Atividade no servidor do Discord, contada pelo bot: minutos em call e mensagens, por dia (Brasília).
-- paid_* guarda quantas "unidades" (10 min de call, 5 mensagens) já viraram AV9coins, para nunca pagar duas vezes.
-- Fica por discord_id: quem ainda não criou conta no site recebe quando entrar.
CREATE TABLE IF NOT EXISTS discord_activity (
  discord_id VARCHAR(32)  NOT NULL,
  day        DATE         NOT NULL,
  voice_min  INT UNSIGNED NOT NULL DEFAULT 0,
  messages   INT UNSIGNED NOT NULL DEFAULT 0,
  paid_voice INT UNSIGNED NOT NULL DEFAULT 0,
  paid_msg   INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (discord_id, day),
  INDEX idx_discord_activity_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
