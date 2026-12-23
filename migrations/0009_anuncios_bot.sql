-- O que o bot já anunciou no Discord (evento aberto, times sorteados), para não repetir.
CREATE TABLE IF NOT EXISTS bot_announcements (
  ref        VARCHAR(100) NOT NULL PRIMARY KEY,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
