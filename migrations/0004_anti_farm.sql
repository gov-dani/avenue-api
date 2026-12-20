-- Primeira vez que alguém curtiu ou seguiu algo. Missões contam daqui, então curtir/descurtir
-- ou seguir/deixar de seguir de novo não rende XP outra vez.
CREATE TABLE IF NOT EXISTS engagement_first (
  user_id   INT UNSIGNED NOT NULL,
  kind      VARCHAR(10)  NOT NULL,
  target_id INT UNSIGNED NOT NULL,
  first_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, kind, target_id),
  INDEX idx_eng_time (first_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO engagement_first (user_id, kind, target_id, first_at) SELECT user_id, 'like', post_id, created_at FROM post_likes;
INSERT IGNORE INTO engagement_first (user_id, kind, target_id, first_at) SELECT follower_id, 'follow', followed_id, created_at FROM user_follows;
