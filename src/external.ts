// Porta única para as APIs de fora (Roblox, Twitch, TikTok, Valorant, geocodificação):
// cache de respostas, limite de chamadas por minuto, disjuntor quando o serviço cai e estatísticas para o /status.

export type Service = 'roblox' | 'twitch' | 'tiktok' | 'valorant' | 'geocode';

export interface Policy {
  label: string;
  /** Chamadas por minuto que a Avenue se permite fazer ao serviço */
  perMinute: number;
  /** Falhas seguidas que abrem o disjuntor */
  breakAfter: number;
  /** Quanto tempo o disjuntor fica aberto */
  breakMs: number;
}

export const POLICIES: Record<Service, Policy> = {
  roblox: { label: 'Roblox', perMinute: 120, breakAfter: 5, breakMs: 30_000 },
  twitch: { label: 'Twitch', perMinute: 120, breakAfter: 5, breakMs: 30_000 },
  tiktok: { label: 'TikTok', perMinute: 60, breakAfter: 5, breakMs: 30_000 },
  valorant: { label: 'Valorant (HenrikDev)', perMinute: 30, breakAfter: 4, breakMs: 60_000 },
  geocode: { label: 'Mapa (Nominatim)', perMinute: 30, breakAfter: 4, breakMs: 60_000 },
};

export type Health = 'ok' | 'degradado' | 'fora' | 'sem-uso';

export interface ServiceStats {
  calls: number;
  failures: number;
  cacheHits: number;
  rateLimited: number;
  shortCircuited: number;
  lastOkAt: number | null;
  lastFailAt: number | null;
  lastError: string;
  lastMs: number;
}

interface Cached {
  status: number;
  contentType: string;
  body: string;
  expires: number;
}

const MAX_CACHE = 500;

/** Estado de um serviço, separado do fetch para dar para testar com relógio e rede falsos. */
export class Guard {
  private cache = new Map<string, Cached>();
  private inflight = new Map<string, Promise<Cached>>();
  private stamps: Record<string, number[]> = {};
  private streak: Record<string, number> = {};
  private openUntil: Record<string, number> = {};
  readonly stats = {} as Record<Service, ServiceStats>;

  constructor(
    private now: () => number = Date.now,
    // Lê o fetch na hora da chamada (e não na criação), para quem troca globalThis.fetch, como os testes
    private send: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {
    for (const s of Object.keys(POLICIES) as Service[]) {
      this.stats[s] = { calls: 0, failures: 0, cacheHits: 0, rateLimited: 0, shortCircuited: 0, lastOkAt: null, lastFailAt: null, lastError: '', lastMs: 0 };
      this.stamps[s] = [];
      this.streak[s] = 0;
      this.openUntil[s] = 0;
    }
  }

  /** Resposta sintética: quem chama já trata 429/503 com a mensagem certa para o usuário. */
  private synthetic(status: number, why: string) {
    return new Response(JSON.stringify({ error: why }), { status, headers: { 'Content-Type': 'application/json' } });
  }

  private fromCache(c: Cached) {
    return new Response(c.body, { status: c.status, headers: { 'Content-Type': c.contentType } });
  }

  private fail(service: Service, why: string) {
    const st = this.stats[service];
    st.failures++;
    st.lastFailAt = this.now();
    st.lastError = why;
    const p = POLICIES[service];
    if (++this.streak[service]! >= p.breakAfter) {
      this.openUntil[service] = this.now() + p.breakMs;
      this.streak[service] = 0;
    }
  }

  async fetch(service: Service, url: string, init: RequestInit = {}, opts: { ttlMs?: number; key?: string } = {}): Promise<Response> {
    const st = this.stats[service];
    const p = POLICIES[service];
    const now = this.now();
    const key = opts.ttlMs ? `${service}|${opts.key ?? `${init.method ?? 'GET'} ${url} ${typeof init.body === 'string' ? init.body : ''}`}` : '';

    if (key) {
      const hit = this.cache.get(key);
      if (hit && hit.expires > now) {
        st.cacheHits++;
        return this.fromCache(hit);
      }
      const pending = this.inflight.get(key);
      if (pending) return this.fromCache(await pending);
    }

    if (this.openUntil[service]! > now) {
      st.shortCircuited++;
      return this.synthetic(503, 'serviço indisponível no momento');
    }
    const recent = (this.stamps[service] = this.stamps[service]!.filter((t) => now - t < 60_000));
    if (recent.length >= p.perMinute) {
      st.rateLimited++;
      return this.synthetic(429, 'limite local de chamadas');
    }
    recent.push(now);

    const run = async (): Promise<Cached> => {
      st.calls++;
      const t0 = this.now();
      try {
        const res = await this.send(url, init);
        st.lastMs = this.now() - t0;
        const body = await res.text();
        const out: Cached = { status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body, expires: 0 };
        // 5xx é o serviço doente. 4xx (inclusive 404 e 429) é a resposta dele, não uma falha dele.
        if (res.status >= 500) this.fail(service, `HTTP ${res.status}`);
        else {
          this.streak[service] = 0;
          st.lastOkAt = this.now();
        }
        if (key && res.ok) {
          if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value!);
          this.cache.set(key, { ...out, expires: this.now() + opts.ttlMs! });
        }
        return out;
      } catch (err) {
        st.lastMs = this.now() - t0;
        this.fail(service, err instanceof Error ? err.name : 'erro de rede');
        throw err;
      }
    };

    if (!key) return this.fromCache(await run());
    const job = run().finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return this.fromCache(await job);
  }

  /** Esquece cache, contadores e disjuntores (testes e reinício manual). */
  reset() {
    this.cache.clear();
    this.inflight.clear();
    for (const s of Object.keys(POLICIES) as Service[]) {
      this.stats[s] = { calls: 0, failures: 0, cacheHits: 0, rateLimited: 0, shortCircuited: 0, lastOkAt: null, lastFailAt: null, lastError: '', lastMs: 0 };
      this.stamps[s] = [];
      this.streak[s] = 0;
      this.openUntil[s] = 0;
    }
  }

  health(service: Service, configured = true): Health {
    if (!configured) return 'sem-uso';
    const st = this.stats[service];
    if (this.openUntil[service]! > this.now()) return 'fora';
    if (st.lastFailAt && (!st.lastOkAt || st.lastFailAt > st.lastOkAt) && this.now() - st.lastFailAt < 5 * 60_000) return 'degradado';
    return 'ok';
  }
}

export const guard = new Guard();
export const guardedFetch = (service: Service, url: string, init?: RequestInit, opts?: { ttlMs?: number; key?: string }) =>
  guard.fetch(service, url, init, opts);
