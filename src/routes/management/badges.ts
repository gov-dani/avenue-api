import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { GRANTABLE, customBadges, isBuiltinGrant, grantEventBadge, loadCustomBadges } from '../../badges.js';
import { query, run } from '../../db.js';
import { parseSvg } from '../../svg.js';
import { badgeDefSchema } from '../../schemas.js';
import { audit } from './shared.js';

// Badges que não se concedem à mão: vêm do cargo ou do perfil
const AUTOMATIC = [
  { key: 'fundador', label: 'Fundador', rule: 'Cargo Fundador' },
  { key: 'lider', label: 'Liderança', rule: 'Cargo Líder' },
  { key: 'equipe', label: 'Equipe', rule: 'Cargo Equipe' },
  { key: 'membro', label: 'Membro', rule: 'Cargo Membro' },
  { key: 'dev', label: 'Desenvolvedor', rule: 'Exclusiva do dono (por Discord ID)' },
  { key: 'desde', label: 'Na Avenue', rule: 'Qualquer cargo acima de visitante' },
  { key: 'discord', label: 'Discord vinculado', rule: 'Conta ligada ao Discord' },
  { key: 'streamer', label: 'Criador de conteúdo', rule: 'Tem link de Twitch, Kick ou YouTube' },
  { key: 'gamer', label: 'Gamer', rule: '3 ou mais jogos no perfil' },
  { key: 'setup', label: 'Setup montado', rule: '4 ou mais periféricos' },
  { key: 'popular', label: 'Popular', rule: '100 ou mais visualizações' },
];

// Ícones do allsvgicons.com: o SVG é baixado uma vez e guardado, só com formas (nada de script ou link)
const ICON_HOST = 'https://i.allsvgicons.com';

/**
 * Decide o SVG guardado da badge: o .svg enviado, o do allsvgicons ("pacote:nome"),
 * ou o que já estava salvo quando só o texto mudou. null = ícone pronto do site; undefined = falhou.
 */
async function resolveIcon(icon: string, upload?: string, saved?: string): Promise<string | null | undefined> {
  if (upload !== undefined) {
    const svg = parseSvg(upload);
    return svg ? JSON.stringify(svg) : undefined;
  }
  if (icon === 'upload') return saved ?? undefined;

  const [pack, name] = icon.split(':');
  if (!pack || !name) return null;
  try {
    const res = await fetch(`${ICON_HOST}/${pack}/${name}.svg`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return undefined;
    const svg = parseSvg(await res.text());
    return svg ? JSON.stringify(svg) : undefined;
  } catch {
    return undefined;
  }
}

/** Prazo da badge no formato do banco (UTC): [modo, até quando, dias]. */
function lifetime(b: { mode: string; until?: string; days?: number }): [string, string | null, number | null] {
  const until = b.until && (b.mode === 'signup' || b.mode === 'everyone') ? new Date(b.until).toISOString().slice(0, 19).replace('T', ' ') : null;
  return [b.mode, until, b.mode === 'people' ? (b.days ?? null) : null];
}

export default async function badgeRoutes(app: FastifyInstance) {
  // ---------- Badges ----------
  async function withHolders() {
    const rows = await query<{ badge: string; n: number }>('SELECT badge, COUNT(*) AS n FROM user_badges WHERE expires_at IS NULL OR expires_at > UTC_TIMESTAMP() GROUP BY badge');
    const count = new Map(rows.map((r) => [r.badge, Number(r.n)]));
    return {
      granted: Object.entries(GRANTABLE).map(([key, b]) => ({ key, ...b, holders: count.get(key) ?? 0 })),
      custom: customBadges().map((b) => ({ ...b, until: b.until ? `${b.until.replace(' ', 'T')}Z` : null, holders: count.get(b.key) ?? 0 })),
      automatic: AUTOMATIC,
    };
  }

  app.get('/owner/badges', withHolders);

  app.post('/owner/badges', async (req, reply) => {
    const parsed = badgeDefSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]!.message });
    if (customBadges().length >= 40) return reply.code(400).send({ error: 'Limite de 40 badges criadas' });

    const { label, desc, color, icon, svgFile } = parsed.data;
    const [mode, until, days] = lifetime(parsed.data);
    const svg = await resolveIcon(icon, svgFile);
    if (svg === undefined) return reply.code(400).send({ error: 'Ícone inválido. Use um .svg simples, sem scripts nem imagens.' });

    const key = `c_${randomBytes(5).toString('hex')}`;
    await run('INSERT INTO badge_defs (badge_key, label, description, color, icon, icon_svg, mode, `until`, days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      key,
      label,
      desc,
      color.toLowerCase(),
      icon,
      svg,
      mode,
      until,
      days,
    ]);
    await loadCustomBadges();
    await grantEventBadge();
    await audit(req.currentUser!, 'badge criada', label);
    return reply.code(201).send(await withHolders());
  });

  app.put<{ Params: { key: string } }>('/owner/badges/:key', async (req, reply) => {
    const parsed = badgeDefSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]!.message });
    if (isBuiltinGrant(req.params.key) || !customBadges().some((b) => b.key === req.params.key)) {
      return reply.code(404).send({ error: 'Badge não encontrada' });
    }

    const { label, desc, color, icon, svgFile } = parsed.data;
    const [mode, until, days] = lifetime(parsed.data);
    const saved = customBadges().find((b) => b.key === req.params.key)?.svg;
    const svg = await resolveIcon(icon, svgFile, saved && JSON.stringify(saved));
    if (svg === undefined) return reply.code(400).send({ error: 'Ícone inválido. Use um .svg simples, sem scripts nem imagens.' });

    await run('UPDATE badge_defs SET label = ?, description = ?, color = ?, icon = ?, icon_svg = ?, mode = ?, `until` = ?, days = ? WHERE badge_key = ?', [
      label,
      desc,
      color.toLowerCase(),
      icon,
      svg,
      mode,
      until,
      days,
      req.params.key,
    ]);
    await loadCustomBadges();
    await grantEventBadge();
    await audit(req.currentUser!, 'badge editada', label);
    return withHolders();
  });

  app.delete<{ Params: { key: string } }>('/owner/badges/:key', async (req, reply) => {
    const badge = customBadges().find((b) => b.key === req.params.key);
    if (!badge) return reply.code(404).send({ error: 'Badge não encontrada' });

    await run('DELETE FROM user_badges WHERE badge = ?', [badge.key]);
    await run('DELETE FROM badge_defs WHERE badge_key = ?', [badge.key]);
    await loadCustomBadges();
    await audit(req.currentUser!, 'badge apagada', badge.label);
    return withHolders();
  });
}
