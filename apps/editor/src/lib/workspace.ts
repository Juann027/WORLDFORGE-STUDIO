// Cliente da API local de workspace. Se indisponível (ex.: build estático), o editor usa só autosave local + ZIP.
import type { ContentPage, ContentQuery } from './bridge';
import type { ContentKind } from '@worldforge/project-core';
import { parseProject, serializeProject, sha256, type FileMap, type Project } from '@worldforge/project-core';

async function req(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(`/api/${path}`, init);
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({ error: r.statusText }))).error), { status: r.status });
  return r;
}

const autosaveSession = globalThis.crypto.randomUUID();
export interface CatalogInfo { id: string; instance: string; syncedAt: string; stale: boolean; count: number; unavailable: string[]; world?: string; online?: boolean }
export const workspace = {
  async catalogs(): Promise<{catalogs: CatalogInfo[]; instances: string[]}> { return (await req('catalogs')).json(); },
  async catalogStatus(id: string): Promise<CatalogInfo> { return (await req('catalogs/' + encodeURIComponent(id) + '/status')).json(); },
  async searchCatalog(id: string, kind: ContentKind, query: ContentQuery & {tag?: string; property?: string; value?: string}): Promise<ContentPage> {
    const qs = new URLSearchParams(Object.entries({kind, ...query}).filter(([,v]) => v !== undefined && v !== '').map(([k,v]) => [k,String(v)]));
    return (await req('catalogs/' + encodeURIComponent(id) + '/search?' + qs)).json();
  },
  async refreshCatalog(id: string, instance: string, metadata?: string, jars?: string[]): Promise<CatalogInfo> { return (await req('catalogs/' + encodeURIComponent(id) + '/refresh', {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({instance, metadata, jars})})).json(); },
  async available(): Promise<boolean> { try { await req('health'); return true; } catch { return false; } },
  async list(): Promise<{ id: string; name: string; revision: number }[]> { return (await req('projects')).json(); },
  async projectSha(id: string): Promise<string | null> { try { return sha256(new Uint8Array(await (await req(`projects/${id}`)).arrayBuffer())); } catch (e) { if ((e as { status?: number }).status === 404) return null; throw e; } },
  async open(id: string): Promise<{ project: Project; sha256: string }> { const text = await (await req("projects/" + id)).text(); return { project: parseProject(text), sha256: sha256(text) }; },
  async save(p: Project, slot: 'project' | 'autosave' | 'delta-base' = 'project', expectedSha256?: string | null, preserve = false): Promise<void> {
    await req(slot === 'project' ? `projects/${p.meta.id}` : `projects/${p.meta.id}/${slot}`, { method: 'PUT', body: serializeProject(p), headers: slot === 'project' ? { 'x-wf-expected-sha256': expectedSha256 ?? 'absent' } : slot === 'autosave' ? { 'x-wf-autosave-session': preserve ? globalThis.crypto.randomUUID() : autosaveSession } : undefined });
  },
  // 0.9.2 Deterministic Apply
  async consumers(): Promise<ConsumerInfo[]> { return (await req('consumers')).json(); },
  async setConsumer(c: { name: string; path?: string; layout?: 'mod' | 'datapack'; remove?: boolean }): Promise<ConsumerInfo[]> { return (await req('consumers', { method: 'POST', body: JSON.stringify(c) })).json(); },
  async planApply(b: { project: string; kind: 'ai' | 'delta' | 'modified'; consumer: string; allowRemove?: boolean; adopt?: Record<string, string> }): Promise<CompactPlan> { return (await req('apply/plan', { method: 'POST', body: JSON.stringify(b) })).json(); },
  async runApply(b: { project: string; kind: 'ai' | 'delta' | 'modified'; consumer: string; planSha256: string; allowRemove?: boolean; adopt?: Record<string, string> }): Promise<{ applyId: string; written: number; deleted: number; report: string }> { return (await req('apply/run', { method: 'POST', body: JSON.stringify(b) })).json(); },
  async recover(consumer: string): Promise<unknown> { return (await req('apply/recover', { method: 'POST', body: JSON.stringify({ consumer }) })).json(); },
  async rollback(consumer: string): Promise<{ applyId: string; restored: number; removed: number }> { return (await req('apply/rollback', { method: 'POST', body: JSON.stringify({ consumer }) })).json(); },
  async load(id: string, slot: 'autosave' | 'delta-base'): Promise<Project | null> {
    try { return parseProject(await (await req(`projects/${id}/${slot}`)).text()); } catch { return null; }
  },
  async copyAssets(from: string, to: string): Promise<void> { await req(`projects/${from}/copy-assets?to=${encodeURIComponent(to)}`, { method: 'POST' }); },
  async putAsset(id: string, path: string, bytes: Uint8Array, stage = false): Promise<void> { await req(`projects/${id}/assets/${path}` + (stage ? '?stage=1' : ''), { method: 'PUT', body: bytes as BodyInit }); },
  async getAsset(id: string, path: string, expectedSha256?: string): Promise<Uint8Array | null> {
    try { return new Uint8Array(await (await req(`projects/${id}/assets/${path}` + (expectedSha256 ? '?sha256=' + expectedSha256 : ''))).arrayBuffer()); } catch { return null; }
  },
  async writeExport(id: string, kind: string, files: FileMap): Promise<string> {
    const body: Record<string, { text?: string; base64?: string }> = {};
    for (const [k, v] of Object.entries(files)) body[k] = typeof v === 'string' ? { text: v } : { base64: toBase64(v) };
    return (await (await req(`exports/${id}/${kind}`, { method: 'POST', body: JSON.stringify(body) })).json()).path;
  },
  // 0.9.1: pasta persistente e migração explícita
  async config(): Promise<WorkspaceConfig> { return (await req('config')).json(); },
  async setConfig(c: { workspace?: string; mcInstance?: string }): Promise<WorkspaceConfig> { return (await req('config', { method: 'POST', body: JSON.stringify(c) })).json(); },
  async bridgeJar(): Promise<{ available: boolean; jar: string | null }> { return (await req('bridge-jar')).json(); },
  async installBridge(instance: string): Promise<{ installed: string; disabled: string[] }> { return (await req('bridge-jar', { method: 'POST', body: JSON.stringify({ instance }) })).json(); },
  async migratePlan(from?: string): Promise<{ from: string; to: string; plan: MigrationItem[] }> { return (await req(`migrate${from ? `?from=${encodeURIComponent(from)}` : ''}`)).json(); },
  async migrate(from: string, projects?: string[]): Promise<{ copied: string[]; skipped: { id: string; reason: string }[]; warnings: string[]; verified: number; assetsChecked: number; report: string }> {
    return (await req('migrate', { method: 'POST', body: JSON.stringify({ from, projects }) })).json();
  },
  async bridgeSession(gameDir?: string): Promise<{ url: string; token: string }> {
    return (await req(`bridge-session${gameDir ? `?gameDir=${encodeURIComponent(gameDir)}` : ''}`)).json();
  },
  // 1.4.1 (recuperado de 1.3.0–1.3.3): salvamento manual com storageId independente + runtime Minecraft gerenciado/externo.
  async saveSession(body: { project: string; storageId?: string; expectedDisk: string | null; binaries: Record<string, string>; baseline?: string; baselineBinaries?: Record<string, string> }): Promise<{ storageId: string; sha256: string }> {
    return (await req('projects/save-session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  },
  async minecraftRuntime(): Promise<ManagedRuntimeStatus> { return (await req('minecraft-runtime')).json(); },
  async installBridgeRuntime(instance?: string): Promise<{ ok: true; installed: string; jarName: string; disabled: string[]; alreadyInstalled: boolean }> {
    return (await req('minecraft-runtime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(instance ? { instance } : {}) })).json();
  },
  async minecraftInstance(path?: string): Promise<ExternalInstanceInfo> {
    return (await req(`minecraft-instance${path ? `?path=${encodeURIComponent(path)}` : ''}`)).json();
  },
  async minecraftConnect(launch = false, pending = false): Promise<{ state: 'connected' | 'external' | 'managed' | 'launcher'; mode: 'managed' | 'external'; instancePath: string; session?: { url: string; token: string } }> {
    return (await req(`minecraft-connect${!launch && pending ? '?pending=1' : ''}`, launch ? { method: 'POST' } : undefined)).json();
  },
};

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface ManagedRuntimeStatus {
  mode: 'managed' | 'external'; instancePath: string; java21: string | null; bridgeBundled: string | null;
  previewRuntimeBundled: boolean; toolchainPrepared: boolean; launchRunning: boolean; lastError: string | null;
}
export interface ExternalInstanceInfo {
  path: string; exists: boolean; minecraftVersion: string | null; neoforgeVersion: string | null;
  compatible: boolean; compatibilityErrors: string[]; compatibilityWarnings: string[];
  modsDir: string; mods: { file: string; size: number; isBridge: boolean }[];
  bridgeInstalled: string | null; bridgeBundled: string | null; bridgeUpToDate: boolean; sessionFound: boolean;
}
export interface MigrationItem { id: string; files: number; bytes: number; conflict: boolean; reason?: string }
export interface WorkspaceConfig { workspace: string; source: 'env' | 'config' | 'legacy'; configFile: string; mcInstance: string; mcInstanceSource: string; managedMinecraft?: boolean; insideInstall: boolean; legacy: { path: string; plan: MigrationItem[] } | null }
export interface ConsumerInfo { name: string; path: string; layout?: 'mod' | 'datapack'; applies: string[] }
export interface CompactPlan { planSha256: string; layout: string; consumer: string; summary: { create: number; update: number; delete: number; skip: number }; ops: { action: string; target: string; binary?: boolean; sha256?: string }[]; conflicts: { path: string; reason: string; adoptSha256?: string }[]; needsAuthorization: string[]; warnings: string[] }

// 1.4/1.4.1: API unificada (/api/ai) — as mesmas ferramentas do MCP e da CLI (`wf op`).
export interface ProposalInfo { id: string; title: string; author: string; created: string; status: 'pending' | 'approved' | 'rejected'; touched: string[]; changeCount: number }
export interface AiActivityEntry { at: string; tool: string; client: string; ok: boolean; durationMs: number; error?: string }
export interface AiStatusInfo {
  ok: boolean; version: string; endpoint: string; localhostOnly: boolean; authRequired: boolean; authToken?: string;
  toolCount: number; permissions: { allowWrite: boolean; requireProposalApproval: boolean; consumers: { name: string; path: string; layout?: string }[] };
  mcpConfig: { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
  recentActivity: AiActivityEntry[];
}
export const ai = {
  async status(): Promise<AiStatusInfo> { return (await req('ai/status')).json(); },
  async setPermissions(allowWrite: boolean): Promise<{ ok: boolean; allowWrite: boolean }> {
    return (await req('ai/permissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allowWrite }) })).json();
  },
  async call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
    const r = await (await req('ai/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, args }) })).json() as { ok: boolean; result?: T; error?: string };
    if (!r.ok) throw new Error(r.error);
    return r.result as T;
  },
  async decision(project: string, proposal: string, status: 'approved' | 'rejected'): Promise<void> { await req('ai/decision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, proposal, status }) }); },
};
