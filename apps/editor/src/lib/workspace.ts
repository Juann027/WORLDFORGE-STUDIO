// Cliente da API local de workspace. Se indisponível (ex.: build estático), o editor usa só autosave local + ZIP.
import { parseProject, serializeProject, type FileMap, type Project } from '@worldforge/project-core';

async function req(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(`/api/${path}`, init);
  if (!r.ok) throw new Error((await r.json().catch(() => ({ error: r.statusText }))).error);
  return r;
}

export const workspace = {
  async available(): Promise<boolean> { try { await req('health'); return true; } catch { return false; } },
  async list(): Promise<{ id: string; name: string; revision: number }[]> { return (await req('projects')).json(); },
  async open(id: string): Promise<Project> { return parseProject(await (await req(`projects/${id}`)).text()); },
  async save(p: Project, slot: 'project' | 'autosave' | 'delta-base' = 'project'): Promise<void> {
    await req(slot === 'project' ? `projects/${p.meta.id}` : `projects/${p.meta.id}/${slot}`, { method: 'PUT', body: serializeProject(p) });
  },
  async load(id: string, slot: 'autosave' | 'delta-base'): Promise<Project | null> {
    try { return parseProject(await (await req(`projects/${id}/${slot}`)).text()); } catch { return null; }
  },
  async copyAssets(from: string, to: string): Promise<void> { await req(`projects/${from}/copy-assets?to=${encodeURIComponent(to)}`, { method: 'POST' }); },
  async putAsset(id: string, path: string, bytes: Uint8Array): Promise<void> { await req(`projects/${id}/assets/${path}`, { method: 'PUT', body: bytes as BodyInit }); },
  async getAsset(id: string, path: string): Promise<Uint8Array | null> {
    try { return new Uint8Array(await (await req(`projects/${id}/assets/${path}`)).arrayBuffer()); } catch { return null; }
  },
  async writeExport(id: string, kind: string, files: FileMap): Promise<string> {
    const body: Record<string, { text?: string; base64?: string }> = {};
    for (const [k, v] of Object.entries(files)) body[k] = typeof v === 'string' ? { text: v } : { base64: toBase64(v) };
    return (await (await req(`exports/${id}/${kind}`, { method: 'POST', body: JSON.stringify(body) })).json()).path;
  },
  // 0.9.1: pasta persistente e migração explícita
  async config(): Promise<WorkspaceConfig> { return (await req('config')).json(); },
  async setConfig(c: { workspace?: string; mcInstance?: string }): Promise<WorkspaceConfig> { return (await req('config', { method: 'POST', body: JSON.stringify(c) })).json(); },
  async migratePlan(from?: string): Promise<{ from: string; to: string; plan: MigrationItem[] }> { return (await req(`migrate${from ? `?from=${encodeURIComponent(from)}` : ''}`)).json(); },
  async migrate(from: string, projects?: string[]): Promise<{ copied: string[]; skipped: { id: string; reason: string }[]; warnings: string[]; verified: number; assetsChecked: number; report: string }> {
    return (await req('migrate', { method: 'POST', body: JSON.stringify({ from, projects }) })).json();
  },
  async bridgeSession(gameDir?: string): Promise<{ url: string; token: string }> {
    return (await req(`bridge-session${gameDir ? `?gameDir=${encodeURIComponent(gameDir)}` : ''}`)).json();
  },
};

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface MigrationItem { id: string; files: number; bytes: number; conflict: boolean; reason?: string }
export interface WorkspaceConfig { workspace: string; source: 'env' | 'config' | 'legacy'; configFile: string; mcInstance: string; mcInstanceSource: string; insideInstall: boolean; legacy: { path: string; plan: MigrationItem[] } | null }
