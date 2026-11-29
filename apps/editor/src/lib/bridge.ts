import type { TerrainSample } from '@worldforge/worldgen';

export interface BridgeHello {
  app: string; protocol: number; bridgeVersion: string; minecraft: string; loader: string; loaderVersion: string;
  mods: { id: string; version: string }[];
  server: { running: boolean; levelName?: string; disposable?: boolean; players?: number; dimensions?: string[] };
  operations: string[];
  limits: { maxPoints: number; maxSize: number; maxBody: number };
}

export const BRIDGE_PROTOCOL = 1;

/** Cliente HTTP do WorldForge Bridge (127.0.0.1, token Bearer). */
export class BridgeClient {
  constructor(readonly url: string, private readonly token: string) {
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) throw new Error('Bridge deve ser local (http://127.0.0.1:porta).');
  }
  private async call<T>(path: string, body?: unknown, timeoutMs = 70000): Promise<T> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    let r: Response;
    try {
      r = await fetch(this.url.replace(/\/$/, '') + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
    } catch (e) {
      throw new Error(diagnose(this.url, e, timeoutMs));
    } finally { clearTimeout(t); }
    const j = await r.json().catch(() => ({ error: `resposta não-JSON (${r.status})` }));
    if (r.status === 401) throw new Error('Bridge 401: token inválido — o token muda a cada início do jogo; use "Ler token da instância" ou copie de worldforge-bridge/session.json.');
    if (!r.ok) throw new Error(`Bridge ${r.status}: ${j.error ?? r.statusText}`);
    return j as T;
  }
  /** Sem token: separa "nada escutando" de "token errado". */
  ping() { return this.call<{ app: string; protocol: number }>('/v1/ping', undefined, 3000); }
  async hello() { await this.ping(); return this.call<BridgeHello>('/v1/hello', undefined, 5000); }
  async registry(name: 'block' | 'biome' | 'dimension' | 'dimension_type' | 'noise_settings') { return (await this.call<{ ids: string[] }>(`/v1/registry/${name}`)).ids; }
  sample(dimension: string, centerX: number, centerZ: number, size: number, step: number) {
    return this.call<TerrainSample>('/v1/sample', { dimension, centerX, centerZ, size, step });
  }
  teleport(dimension: string, x: number, z: number) { return this.call<{ ok: boolean; player: string }>('/v1/teleport', { dimension, x, z }); }
}

function diagnose(url: string, e: unknown, timeoutMs: number): string {
  const aborted = (e as Error)?.name === 'AbortError';
  return aborted
    ? `Bridge em ${url} não respondeu em ${timeoutMs / 1000} s (porta aberta mas servidor travado ou amostra longa). Veja no log do Minecraft as linhas "[WorldForge] Autoteste".`
    : `Sem conexão com ${url} (${(e as Error)?.message ?? e}). Verifique: Minecraft aberto com o WorldForge Bridge; linha "[WorldForge] Autoteste OK" no log; porta igual à de worldforge-bridge/session.json; use http://127.0.0.1 (não "localhost").`;
}
