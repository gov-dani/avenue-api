-- Loja de decorações: saldo em AV9coins (cada linha é um ganho ou um gasto) e as decorações que cada pessoa comprou.
-- O trio (user_id, kind, ref) impede ganhar duas vezes pelo mesmo motivo; gastos usam ref único por compra.
CREATE TABLE IF NOT EXISTS coin_log (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  kind       VARCHAR(16)  NOT NULL,
  ref        VARCHAR(80)  NOT NULL,
  amount     INT          NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_coin (user_id, kind, ref),
  INDEX idx_coin_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_decorations (
  user_id    INT UNSIGNED NOT NULL,
  deco_id    VARCHAR(48)  NOT NULL,
  price      INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, deco_id),
  INDEX idx_deco_owned (deco_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem já tinha XP começa com o mesmo tanto em AV9coins (1 XP = 1 AV9coin), menos o histórico antigo
INSERT IGNORE INTO coin_log (user_id, kind, ref, amount)
  SELECT user_id, 'xp', LEFT(CONCAT(kind, ':', ref), 80), amount FROM xp_log WHERE amount > 0 AND kind <> 'legado';
