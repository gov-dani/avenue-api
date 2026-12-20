-- Travas no próprio banco: mesmo que um bug ou alguém com acesso tente gravar um lançamento absurdo, o banco recusa.
-- Gasto (compra, presente) é sempre negativo; ganho é sempre positivo e pequeno.
ALTER TABLE coin_log ADD CONSTRAINT chk_coin_sign CHECK (
  (kind IN ('compra', 'presente') AND amount < 0 AND amount >= -100000)
  OR (kind NOT IN ('compra', 'presente') AND amount > 0 AND amount <= 100000)
);
ALTER TABLE user_decorations ADD CONSTRAINT chk_deco_price CHECK (price > 0);
ALTER TABLE decoration_gifts ADD CONSTRAINT chk_gift_price CHECK (price > 0);
ALTER TABLE decoration_gifts ADD CONSTRAINT chk_gift_not_self CHECK (from_user <> to_user);
