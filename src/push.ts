import * as webpush from 'web-push';
import { query, run } from './db.js';
import { env } from './env.js';
import { isPushEndpoint } from './push-hosts.js';

export const pushEnabled = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
if (pushEnabled) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);

export interface PushPayload {
  title: string;
  body: string;
  /** Caminho no site que abre ao tocar no aviso */
  url: string;
}

/** Manda o aviso para todos os aparelhos da pessoa. Nunca derruba quem chamou: falha só vai para o log do chamador. */
export async function pushTo(userId: number, payload: PushPayload): Promise<number> {
  if (!pushEnabled) return 0;
  const subs = await query<{ id: number; endpoint: string; p256dh: string; auth: string }>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
    [userId],
  );
  let sent = 0;
  const body = JSON.stringify({ ...payload, body: payload.body.slice(0, 140) });
  await Promise.all(
    subs.map(async (s) => {
      // Inscrição gravada antes da lista de serviços: apaga em vez de chamar um host qualquer
      if (!isPushEndpoint(s.endpoint)) {
        await run('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
        return;
      }
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 60 * 60 * 24 });
        sent++;
      } catch (err) {
        // 404/410: o aparelho cancelou ou o navegador apagou a inscrição
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await run('DELETE FROM push_subscriptions WHERE id = ?', [s.id]);
      }
    }),
  );
  return sent;
}
