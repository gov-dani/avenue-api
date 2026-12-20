import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPushEndpoint } from '../src/push-hosts.ts';

test('aceita os serviços de push reais', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc123',
    'https://updates.push.services.mozilla.com/wpush/v2/xyz',
    'https://web.push.apple.com/QAbc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://fcm.googleapis.com:443/fcm/send/abc',
  ]) assert.ok(isPushEndpoint(ok), ok);
});

test('recusa destinos internos, hosts parecidos e esquemas errados', () => {
  for (const bad of [
    'https://127.0.0.1/x', 'https://localhost/x', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://10.0.0.5/x',
    'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilfcm.googleapis.com.attacker.io/x',
    'https://notify.windows.com.evil.com/x', 'https://user:pass@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x',
    'https://evil.com/?https://fcm.googleapis.com', 'ftp://fcm.googleapis.com/x', 'nao-e-url', '',
  ]) assert.ok(!isPushEndpoint(bad), bad);
});
