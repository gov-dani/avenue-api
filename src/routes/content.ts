import type { FastifyInstance } from 'fastify';
import { requireManager } from '../auth.js';
import { SCHEMAS, createContent, listContent, type Kind } from '../content.js';
import { queryOne, run } from '../db.js';
import { firstIssue } from '../schemas.js';
import type { EventRules } from '../signup-rules.js';

const KINDS: { kind: Kind; path: string; label: string }[] = [
  { kind: 'event', path: 'events', label: 'evento' },
  { kind: 'announcement', path: 'announcements', label: 'comunicado' },
];

/** Mudou a data, o prazo ou o tamanho do time: o sorteio feito deixa de valer e roda de novo na hora certa. */
async function dropStaleDraw(slug: string, next: EventRules) {
  const row = await queryOne<{ data: string }>("SELECT data FROM site_content WHERE kind = 'event' AND slug = ?", [slug]);
  if (!row) return;
  const old = JSON.parse(row.data) as EventRules;
  const changed = (['date', 'signupUntil', 'teamSize', 'team'] as const).some((k) => old[k] !== next[k]);
  if (changed) await run('DELETE FROM event_draws WHERE event_slug = ?', [slug]);
}

export default async function contentRoutes(app: FastifyInstance) {
  for (const { kind, path, label } of KINDS) {
    const audit = (actor: string, action: string, slug: string) =>
      run('INSERT INTO audit_log (actor, action, target, detail) VALUES (?, ?, ?, ?)', [actor, `${label} ${action}`, slug, '']);

    app.get(`/content/${path}`, async () => listContent(kind));

    app.post(`/owner/content/${path}`, { preHandler: requireManager }, async (req, reply) => {
      const body = SCHEMAS[kind].safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: firstIssue(body.error) });
      const slug = await createContent(kind, body.data);
      await audit(req.currentUser!.username, 'criado', slug);
      return reply.code(201).send({ ...body.data, slug });
    });

    app.put<{ Params: { slug: string } }>(`/owner/content/${path}/:slug`, { preHandler: requireManager }, async (req, reply) => {
      const body = SCHEMAS[kind].safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: firstIssue(body.error) });
      const { slug } = req.params;
      if (!(await queryOne('SELECT 1 FROM site_content WHERE kind = ? AND slug = ?', [kind, slug]))) {
        return reply.code(404).send({ error: `Esse ${label} não existe mais` });
      }
      if (kind === 'event') await dropStaleDraw(slug, body.data as EventRules);
      await run('UPDATE site_content SET data = ? WHERE kind = ? AND slug = ?', [JSON.stringify(body.data), kind, slug]);
      await audit(req.currentUser!.username, 'editado', slug);
      return { ...body.data, slug };
    });

    app.delete<{ Params: { slug: string } }>(`/owner/content/${path}/:slug`, { preHandler: requireManager }, async (req, reply) => {
      const res = await run('DELETE FROM site_content WHERE kind = ? AND slug = ?', [kind, req.params.slug]);
      if (kind === 'event') await run('DELETE FROM event_draws WHERE event_slug = ?', [req.params.slug]);
      if (res.affectedRows > 0) await audit(req.currentUser!.username, 'apagado', req.params.slug);
      return reply.code(204).send();
    });
  }
}
