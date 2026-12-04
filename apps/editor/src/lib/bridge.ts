import type { TerrainSample } from '@worldforge/worldgen';
import type { ContentKind, FileMap } from '@worldforge/project-core';

export interface BridgeHello {
  app: string; protocol: number; bridgeVersion: string; minecraft: string; loader: string; loaderVersion: string;
  mods: { id: string; version: string }[];
  server: { running: boolean; levelName?: string; disposable?: boolean; players?: number; dimensions?: string[]; packs?: string[] };
  operations: string[];
  limits: { maxPoints: number; maxSize: number; maxBody: number };
}

export const BRIDGE_PROTOCOL = 1;
export interface TestWorld { name: string; state: 'disposable' | 'protected' | 'open' | 'unmarked'; deletable: boolean; sizeBytes?: number; modified?: number; namespace?: string; dimension?: string; seed?: number; createdAt?: number }
export interface WorldsList { worlds: TestWorld[]; realSaves: number; retentionDays: number; saves: string }

export type SampleMode = 'fast' | 'balanced' | 'detailed';
export interface SampleMetric { pass: number; n: number; step: number; points: number; reused: number; loaded: number; cacheHits: number; generated: number; loadedMs: number; generatorMs: number; msPerGeneratedColumn: number; passMs: number; threads: number }
export interface SampleStatus {
  id: string; state: 'running' | 'done' | 'cancelled' | 'timeout' | 'failed'; mode: SampleMode;
  progress: number; pass: number; passes: number; elapsedMs: number; threads: number;
  error?: string; cancelReason?: string; metrics: SampleMetric[];
  sample?: TerrainSample & { pass: number; passes: number; partial: boolean };
}
export interface SampleRequestBody { dimension: string; centerX: number; centerZ: number; size: number; step: number; mode: SampleMode }
export type PreviewProfile = 'fast' | 'balanced' | 'full';
export interface LivePreviewOptions { profile: PreviewProfile; render: number; simulation: number; spawns: boolean; fluids: boolean }
export interface PreviewProgress {
  profile: PreviewProfile; fluids: boolean; requested: number; pending: number; completed: number; mainQueue: number;
  mspt: number; tps: number; render: number; simulation: number; clientChunks: number; elapsedMs: number;
  initialLoaded: number; generated: number; generatedAtEntry: number; stallMs?: number; overloaded: boolean; x?: number; y?: number; z?: number;
}
export interface ApplyStatus {
  state: 'idle' | 'leaving' | 'creating' | 'opening' | 'loading' | 'arming' | 'preparing' | 'arriving' | 'ready' | 'closing' | 'closed' | 'failed';
  world?: string; dimension?: string; action?: string; error?: string; id?: string; elapsedMs?: number; closingMs?: number;
  progress?: Partial<PreviewProgress>;
}

export type { ContentKind };

/** Item de /v1/content/{kind}. Campos extras variam por tipo (só dados, nunca assets). */
export interface ContentItem {
  id: string; ns: string; mod: string; nameKey?: string; detailError?: string; modVersion?: string; translation?: string; semantic?: { name?: string; description?: string; purpose?: string; artisticPurpose?: string; mechanicalPurpose?: string; categories?: string[]; restrictions?: string[]; environments?: string[] };
  properties?: Record<string, string[]>; defaults?: Record<string, string>; color?: string; render?: 'cube' | 'complex'; fluid?: string; // block
  source?: boolean; block?: string; // fluid
  category?: string; width?: number; height?: number; // entity
  temperature?: number; precipitation?: boolean; // biome
  type?: string; step?: string; structures?: string[]; placement?: string; feature?: string; configuredFeature?: string; // worldgen
  registry?: string; size?: number; values?: string[]; // tag
}
export interface ContentPage { kind: ContentKind; total: number; offset: number; limit: number; registry?: string; namespaces: Record<string, { count: number; mod: string }>; items: ContentItem[] }
export interface ContentQuery { q?: string; ns?: string; mod?: string; offset?: number; limit?: number; registry?: string; valuesLimit?: number }

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, fail) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); fail(new DOMException('cancelado', 'AbortError')); }, { once: true });
});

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
        signal: ctl.signal, redirect: 'error',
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
  // 0.9.1 Test Worlds Manager
  worlds() { return this.call<WorldsList>('/v1/worlds', undefined, 130000); }
  protectWorld(name: string, value: boolean) { return this.call<WorldsList>('/v1/worlds/protect', { name, protected: value }, 130000); }
  deleteWorlds(names: string[]) { return this.call<{ deleted: string[]; refused: { name: string; reason: string }[]; list: WorldsList }>('/v1/worlds/delete', { names, confirm: true }, 130000); }
  setRetention(days: number) { return this.call<WorldsList>('/v1/worlds/retention', { days }, 130000); }
  async registry(name: 'block' | 'biome' | 'dimension' | 'dimension_type' | 'noise_settings') { return (await this.call<{ ids: string[] }>(`/v1/registry/${name}`)).ids; }
  /** Conteúdo vanilla + mods (busca/namespace/mod/paginação). Registries de datapack exigem mundo aberto. */
  content(kind: ContentKind, q: ContentQuery = {}) {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
    return this.call<ContentPage>(`/v1/content/${kind}?${qs}`, undefined, 10000);
  }
  /**
   * Amostra nativa progressiva: inicia o job e consulta o status (~300 ms) até terminar.
   * Abortar o signal cancela o job no Bridge (cancelamento cooperativo real, nada fica rodando).
   */
  async runSample(req: SampleRequestBody, onUpdate: (s: SampleStatus) => void, signal: AbortSignal): Promise<SampleStatus> {
    let st = await this.call<SampleStatus>('/v1/sample/start', req, 10000);
    onUpdate(st);
    let have = 0;
    try {
      while (st.state === 'running') {
        await sleep(300, signal);
        st = await this.call<SampleStatus>(`/v1/sample/status?id=${st.id}&have=${have}`, undefined, 10000);
        if (st.sample) have = st.sample.pass;
        onUpdate(st);
      }
      return st;
    } catch (e) {
      if (signal.aborted) await this.call('/v1/sample/cancel', { id: st.id }, 3000).catch(() => undefined);
      throw e;
    }
  }
  /** Texto em `files`; NBTs autorizados em `binaries` (base64) — o Bridge decodifica, valida e grava os bytes intactos. */
  apply(body: { namespace: string; dimension: string; seed: string; files: FileMap; preview?: LivePreviewOptions & { x: number; z: number } }) {
    const files: Record<string, string> = {}, binaries: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.files)) if (typeof v === 'string') files[k] = v; else binaries[k] = toBase64(v);
    return this.call<ApplyStatus>('/v1/apply', { ...body, files, ...(Object.keys(binaries).length ? { binaries } : {}) }, 30000);
  }
  applyStatus() { return this.call<ApplyStatus>('/v1/apply/status', undefined, 5000); }
  cancelPreview(id?: string) { return this.call<ApplyStatus>('/v1/preview/cancel', { id }, 5000); }
  movePreview(dimension: string, x: number, z: number) { return this.call<ApplyStatus>('/v1/preview/move', { dimension, x, z }, 5000); }
  teleport(dimension: string, x: number, z: number) { return this.call<{ ok: boolean; player: string }>('/v1/teleport', { dimension, x, z }); }
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function diagnose(url: string, e: unknown, timeoutMs: number): string {
  const aborted = (e as Error)?.name === 'AbortError';
  return aborted
    ? `Bridge em ${url} não respondeu em ${timeoutMs / 1000} s (porta aberta mas servidor travado ou amostra longa). Veja no log do Minecraft as linhas "[WorldForge] Autoteste".`
    : `Sem conexão com ${url} (${(e as Error)?.message ?? e}). Verifique: Minecraft aberto com o WorldForge Bridge; linha "[WorldForge] Autoteste OK" no log; porta igual à de worldforge-bridge/session.json; use http://127.0.0.1 (não "localhost").`;
}
