-- Selos do perfil: a pessoa escolhe a ordem e quais esconder (chaves separadas por virgula)
ALTER TABLE user_profiles ADD COLUMN badge_order TEXT NULL, ADD COLUMN badge_hidden TEXT NULL;
