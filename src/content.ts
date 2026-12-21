/** Eventos e comunicados do site. Ficam na tabela site_content e são editados em /owner. */
import { z } from 'zod';
import { query, queryOne, run } from './db.js';

const date = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Escolha uma data válida');
const text = (max: number, what: string) =>
  z.string().trim().min(1, `Preencha ${what}`).max(max, `Texto grande demais em ${what}`);
const lines = (max: number) => z.array(z.string().trim().min(1).max(max)).max(60);

// Capa: imagem enviada pelo site, link https ou um arquivo antigo de public/v2/
const cover = z
  .string()
  .max(500)
  .regex(/^(\/api\/media\/[\w.-]+|https:\/\/\S+|[\w-]+\.(webp|png|jpe?g|gif))$/, 'Capa inválida')
  .optional();

const eventSchema = z.object({
  date,
  time: text(20, 'o horário'),
  title: text(120, 'o título'),
  summary: text(240, 'o resumo'),
  where: text(120, 'o local'),
  cover,
  description: lines(3000).min(1, 'Escreva a descrição'),
  details: z.array(z.object({ label: text(60, 'o nome da informação'), value: text(200, 'o valor da informação') })).max(20).optional(),
  rules: lines(400).optional(),
  steps: lines(400).optional(),
  signupUrl: z.string().max(500).regex(/^https:\/\/\S+$/, 'O link de inscrição precisa começar com https://').optional(),
  spots: z.number().int().min(1).max(100000).optional(),
  team: z.boolean().optional(),
  teamSize: z.number().int().min(2).max(20).optional(),
  fullTeams: z.boolean().optional(),
  signupUntil: date.optional(),
});

const announcementSchema = z.object({
  date,
  tag: text(40, 'a etiqueta'),
  title: text(160, 'o título'),
  summary: text(300, 'o resumo'),
  cover,
  body: lines(5000).min(1, 'Escreva o texto do comunicado'),
  pinned: z.boolean().optional(),
});

export const SCHEMAS = { event: eventSchema, announcement: announcementSchema };
export type Kind = keyof typeof SCHEMAS;

export function slugify(title: string) {
  return (
    title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'item'
  );
}

export async function listContent(kind: Kind) {
  const rows = await query<{ slug: string; data: string }>('SELECT slug, data FROM site_content WHERE kind = ?', [kind]);
  return rows.map((r) => ({ ...(JSON.parse(r.data) as object), slug: r.slug }));
}

/** O endereço nasce do título e não muda mais: links e inscrições dependem dele. */
export async function createContent(kind: Kind, data: { title: string }) {
  const base = slugify(data.title);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    // slug de evento apagado que ainda tem inscritos não é reaproveitado
    if (kind === 'event' && (await queryOne('SELECT 1 FROM event_signups WHERE event_slug = ? LIMIT 1', [slug]))) continue;
    const res = await run('INSERT IGNORE INTO site_content (kind, slug, data) VALUES (?, ?, ?)', [kind, slug, JSON.stringify(data)]);
    if (res.affectedRows > 0) return slug;
  }
}

/** Na primeira vez que sobe, leva para o banco o que antes estava escrito no código do site. */
export async function seedContent() {
  if (await queryOne("SELECT 1 FROM site_content WHERE kind = 'meta' AND slug = 'seeded'")) return;
  const put = (kind: Kind, slug: string, data: object) =>
    run('INSERT IGNORE INTO site_content (kind, slug, data) VALUES (?, ?, ?)', [kind, slug, JSON.stringify(data)]);
  for (const { slug, ...e } of SEED_EVENTS) await put('event', slug, e);
  for (const { slug, ...a } of SEED_ANNOUNCEMENTS) await put('announcement', slug, a);
  await run("INSERT IGNORE INTO site_content (kind, slug, data) VALUES ('meta', 'seeded', '{}')");
}

const SEED_EVENTS = [
  {
    slug: 'noite-da-familia',
    date: '2026-12-27',
    time: '21h',
    title: 'Noite da família',
    summary: 'Resenha, jogos e premiações para quem é da Avenue.',
    where: 'Discord da Avenue',
    description: [
      'Uma noite para a família se reunir, jogar junto e conversar sem pressa. Vai ter jogos, sorteios e premiações para os membros que aparecerem.',
      'Entre na call a partir das 21h e traga quem quiser. Todo mundo é bem-vindo.',
    ],
    details: [
      { label: 'Data', value: '27 de dezembro, 21h' },
      { label: 'Local', value: 'Discord da Avenue' },
      { label: 'Vagas', value: 'Sem limite' },
      { label: 'Premiação', value: 'Sorteios durante a noite' },
    ],
    rules: ['Respeito acima de tudo', 'Entrar na call do evento no horário', 'Seguir as regras do servidor'],
    steps: ['Entre no Discord da Avenue', 'Clique em "Quero participar"', 'Fique de olho nos avisos no dia'],
    signupUntil: '2026-12-27',
  },
  {
    slug: 'avenue-cup',
    date: '2027-01-10',
    time: '20h',
    title: 'Avenue Cup',
    summary: 'O torneio da Avenue. Monte seu time e dispute o troféu.',
    where: 'Discord da Avenue',
    cover: 'avenue-cup.webp',
    description: [
      'A Avenue Cup é o torneio da família. Monte seu time, escolha o nome e venha disputar o troféu.',
      'Os confrontos serão sorteados no dia e acompanhados ao vivo na call. Os melhores times levam a premiação.',
    ],
    details: [
      { label: 'Data', value: '10 de janeiro, 20h' },
      { label: 'Local', value: 'Discord da Avenue' },
      { label: 'Formato', value: 'Times, mata-mata' },
      { label: 'Vagas', value: '16 times' },
      { label: 'Premiação', value: 'Para os 3 primeiros' },
    ],
    rules: ['Times com o número de jogadores definido pela liderança', 'Todos precisam ser membros da Avenue', 'Quem faltar no horário perde a vaga'],
    steps: ['Entre no Discord da Avenue', 'Clique em "Quero participar" e avise o nome do time', 'Aguarde a confirmação da liderança'],
    signupUntil: '2027-01-09',
    spots: 16,
    team: true,
  },
];

const SEED_ANNOUNCEMENTS = [
  {
    slug: 'site-novo',
    date: '2026-12-15',
    tag: 'Novidade',
    title: 'O site da Avenue está de cara nova',
    summary: 'Novo visual, páginas de membros e ranking renovadas e muito mais por vir.',
    body: [
      'A Avenue ganhou um site novo, com um visual mais limpo e páginas renovadas para membros e ranking.',
      'Agora também temos eventos com inscrição pelo próprio site. Fique de olho, porque vem mais coisa por aí.',
    ],
    pinned: true,
  },
  {
    slug: 'fique-de-olho-no-discord',
    date: '2026-12-10',
    tag: 'Aviso',
    title: 'Fique de olho no Discord',
    summary: 'Os avisos e as datas dos eventos saem primeiro por lá.',
    body: [
      'O Discord da Avenue continua sendo o lugar onde tudo é falado primeiro: avisos, datas de eventos e resultados.',
      'Entre no servidor e ative as notificações do canal de avisos para não perder nada.',
    ],
  },
];

