# Migrations

`schema.sql` é a base (tabelas e ALTERs antigos, repetíveis). Mudanças novas no banco vão aqui,
um arquivo por mudança, nomeado `NNNN_descricao.sql` (ex.: `0001_posts_index.sql`).

- Cada arquivo roda uma única vez, em ordem de nome, e fica registrado em `schema_migrations`.
- Não edite um arquivo já aplicado: crie outro. Se o conteúdo mudar, a API recusa subir.
- Várias instâncias da API subindo juntas são seguras: só uma aplica, as outras esperam.
- Comentários `--` e vários comandos separados por `;` são aceitos.
