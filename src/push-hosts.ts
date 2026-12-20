/**
 * Só estes serviços de push entram. O endpoint vem do navegador do usuário e o servidor faz uma requisição
 * para ele a cada aviso: sem esta lista, alguém logado cadastraria https://127.0.0.1/... ou um IP interno (SSRF).
 */
const EXACT = new Set([
  'fcm.googleapis.com', // Chrome, Edge, Opera, Brave, Android
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com', // Safari e PWA no iPhone
]);
const SUFFIX = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];

export function isPushEndpoint(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return EXACT.has(host) || SUFFIX.some((s) => host.endsWith(s));
}
