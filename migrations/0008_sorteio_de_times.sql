-- Time completo: nicks dos companheiros de quem inscreveu, um por linha. Vazio = inscrição individual.
ALTER TABLE event_signups ADD COLUMN members VARCHAR(500) NOT NULL DEFAULT '';

-- Resultado do sorteio de times de um evento: data = { teams: [{ name, players: [{ userId, nick }] }], reserves: [] }
CREATE TABLE IF NOT EXISTS event_draws (
  event_slug VARCHAR(60) NOT NULL PRIMARY KEY,
  data       MEDIUMTEXT  NOT NULL,
  drawn_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
