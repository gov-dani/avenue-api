-- Presentes da loja: quem manda paga, quem recebe já fica com a decoração.
-- opened_at fica vazio até a pessoa ver o presente abrindo no painel.
CREATE TABLE IF NOT EXISTS decoration_gifts (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  from_user  INT UNSIGNED NOT NULL,
  to_user    INT UNSIGNED NOT NULL,
  deco_id    VARCHAR(48)  NOT NULL,
  price      INT UNSIGNED NOT NULL,
  message    VARCHAR(140) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  opened_at  DATETIME     NULL,
  INDEX idx_gift_to (to_user, opened_at),
  INDEX idx_gift_from (from_user),
  FOREIGN KEY (from_user) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (to_user) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
