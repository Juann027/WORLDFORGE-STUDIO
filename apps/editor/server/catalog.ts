import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { BridgeClient, type BridgeHello, type ContentItem } from '../src/lib/bridge';
import { CONTENT_KINDS, MOB_CATEGORIES, moddedRefs, projectBiomes, type ContentKind, type ContentRef, type Project } from '@worldforge/project-core';
import { parseBlockState } from '@worldforge/worldgen';
import { readUserConfig, shaHex } from './workspaceCore';

export interface Semantic {
  name?: string; description?: string; purpose?: string; artisticPurpose?: string; mechanicalPurpose?: string; categories?: string[];
  restrictions?: string[]; environments?: string[];
}
export interface Entry extends ContentItem {
  kind: ContentKind; scope: string; semantic?: Semantic; translation?: string;
  provenance: 'minecraft'; ownership: 'namespace-match' | 'unknown'; modVersion?: string; stale?: boolean;
}
interface Snapshot {
  format: 1; id: string; instance: string; syncedAt: string; signature: string; world?: string;
  mods: BridgeHello['mods']; entries: Entry[]; complete: string[]; unavailable: string[];
  changes: { added: number; removed: number; changedMods: string[] };
}
export interface Search {
  kind?: ContentKind; q?: string; ns?: string; mod?: string; registry?: string;
  tag?: string; property?: string; value?: string; offset?: number; limit?: number;
}
const ID = /^[a-z0-9_-]{1,64}$/;
const RL = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const STATIC = new Set(['block', 'item', 'fluid', 'entity']);
export const TAGS = ['block', 'item', 'fluid', 'entity', 'biome', 'structure', 'configured_feature', 'placed_feature', 'template_pool', 'damage_type'];
const TTL = 24 * 60 * 60 * 1000;
const registryAlias = (r: string) => {
  const path = r.replace(/^minecraft:/, '').replace(/^worldgen\//, '');
  return path === 'entity_type' ? 'entity' : path;
};
const scopeOf = (kind: string, registry?: string) => kind === 'tag' ? 'tag:' + registryAlias(registry || 'block') : kind;
const entryKey = (e: Entry) => e.scope + '/' + e.id;
const fingerprint = (h: BridgeHello) => shaHex(JSON.stringify([h.minecraft, h.loaderVersion, [...h.mods].sort((a,b) => a.id.localeCompare(b.id)), h.server.running, h.server.levelName, h.server.dimensions, h.server.packs]));
const stale = (s: Snapshot) => Date.now() - Date.parse(s.syncedAt) > TTL;
const catalogPath = (root: string, id: string) => {
  if (!ID.test(id)) throw new Error('Invalid catalog ID');
  return checkedPath(root, 'catalogs/' + id + '.json');
};
function buildIndex(s: Snapshot) {
  const byScope = new Map<string, Entry[]>(), byId = new Map<string, Entry[]>();
  for (const e of s.entries) {
    const a = byScope.get(e.scope) ?? []; a.push(e); byScope.set(e.scope, a);
    const b = byId.get(e.id) ?? []; b.push(e); byId.set(e.id, b);
  }
  return {byScope, byId};
}
const cache = new Map<string, {mtime: number; size: number; ino: number; snapshot: Snapshot; index: ReturnType<typeof buildIndex>}>();
function load(root: string, id: string) {
  const p = catalogPath(root, id);
  if (!existsSync(p)) throw new Error('Catalog not synchronized: ' + id);
  const stat = lstatSync(p);
  const cached = cache.get(p);
  if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size && cached.ino === stat.ino) return cached;
  const s = JSON.parse(readFileSync(p, 'utf8')) as Snapshot;
  if (s.format !== 1 || s.id !== id || !Array.isArray(s.entries)) throw new Error('Invalid catalog format');
  const record = {mtime: stat.mtimeMs, size: stat.size, ino: stat.ino, snapshot: s, index: buildIndex(s)};
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(p, record);
  return record;
}
function info(s: Snapshot) {
  return { id: s.id, instance: s.instance, syncedAt: s.syncedAt, world: s.world, signature: s.signature, stale: stale(s) || s.entries.some(e => e.stale), count: s.entries.length, complete: s.complete, unavailable: s.unavailable, changes: s.changes };
}
export function listCatalogs(root: string) {
  const dir = checkedPath(root, 'catalogs');
  return existsSync(dir) ? readdirSync(dir).sort().filter(f => /^[a-z0-9_-]{1,64}\.json$/.test(f)).map(f => info(load(root, f.slice(0, -5)).snapshot)) : [];
}
function save(root: string, s: Snapshot) {
  const target = catalogPath(root, s.id);
  mkdirSync(dirname(target), { recursive: true });
  const tmp = checkedPath(root, 'catalogs/.' + randomUUID() + '.tmp');
  try { writeFileSync(tmp, JSON.stringify(s), { flag: 'wx' }); renameSync(tmp, target); cache.delete(target); }
  finally { if (existsSync(tmp)) unlinkSync(tmp); }
}
export function configuredBridge(repoRoot: string, instance = 'default') {
  const cfg = readUserConfig();
  const path = instance === 'default' ? process.env.WF_MC_INSTANCE ?? cfg.mcInstance ?? join(repoRoot, 'bridge', 'run', 'client') : cfg.catalogInstances?.[instance];
  if (!ID.test(instance) || typeof path !== 'string' || !isAbsolute(path)) throw new Error('Minecraft instance not configured');
  try {
    const session = JSON.parse(readFileSync(checkedPath(path, 'worldforge-bridge/session.json'), 'utf8'));
    if (typeof session.url !== 'string' || typeof session.token !== 'string' || !session.token) throw new Error();
    return new BridgeClient(session.url, session.token);
  } catch { throw new Error('Invalid or unavailable local Bridge session'); }
}
export function instances() { return ['default', ...Object.keys(readUserConfig().catalogInstances ?? {}).filter(x => ID.test(x) && x !== 'default')]; }

function importPath(root: string, file: string, ext: string, max: number) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(file) || !file.toLowerCase().endsWith(ext)) throw new Error('Invalid import filename');
  const p = checkedPath(root, 'imports/' + file), stat = lstatSync(p);
  if (!stat.isFile() || stat.size > max) throw new Error('Invalid or oversized import');
  return p;
}
/** Explicit developer declarations from workspace/imports. Registry facts remain separate. */
function metadata(root: string, file?: string): Map<string, Semantic> {
  if (!file) return new Map();
  return parseMetadata(JSON.parse(readFileSync(importPath(root, file, '.json', 2 * 1024 * 1024), 'utf8')));
}
function parseMetadata(obj: unknown): Map<string, Semantic> {
  if (!Array.isArray(obj)) throw new Error('Metadata must be an array');
  const out = new Map<string, Semantic>();
  for (const x of obj) {
    if (!x || typeof x !== 'object' || !CONTENT_KINDS.includes(x.kind) || !RL.test(x.id)) throw new Error('Invalid metadata entry');
    const m: Semantic = {};
    for (const k of ['name', 'description', 'purpose', 'artisticPurpose', 'mechanicalPurpose'] as const) if (typeof x[k] === 'string') m[k] = x[k].slice(0, 1024);
    for (const k of ['categories', 'restrictions', 'environments'] as const) if (Array.isArray(x[k])) m[k] = x[k].filter((v: unknown) => typeof v === 'string').slice(0, 20).map((v: string) => v.slice(0, 160));
    out.set(scopeOf(x.kind, x.registry) + '/' + x.id, m);
  }
  return out;
}
/** Read selected language JSON as data only. No code, extraction or arbitrary filesystem paths. */
async function translations(root: string, jars: string[] = []) {
  if (!Array.isArray(jars) || jars.length > 16) throw new Error('At most 16 authorized JARs');
  const out = new Map<string, string>(), declared = new Map<string, Semantic>();
  for (const jar of jars) {
    const zip = await JSZip.loadAsync(readFileSync(importPath(root, jar, '.jar', 64 * 1024 * 1024)));
    for (const [path, file] of Object.entries(zip.files)) {
      if (path !== 'META-INF/worldforge-content.json' && !/^assets\/[a-z0-9_.-]+\/lang\/en_us\.json$/.test(path) || file.dir) continue;
      const size = (file as unknown as {_data?: {uncompressedSize?: number}})._data?.uncompressedSize;
      if (typeof size !== 'number' || size > 2 * 1024 * 1024) continue;
      const raw = await new Promise<Buffer>((resolve, reject) => {
        const parts: Buffer[] = [];
        let bytes = 0;
        const stream = file.nodeStream();
        stream.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            stream.pause();
            (stream as unknown as {destroy?: () => void}).destroy?.();
            reject(new Error('Expanded JAR metadata exceeds limit'));
          } else parts.push(chunk);
        });
        stream.on('error', reject);
        stream.on('end', () => resolve(Buffer.concat(parts)));
      });
      const j = JSON.parse(raw.toString('utf8'));
      if (path === 'META-INF/worldforge-content.json') { for (const [key,value] of parseMetadata(j)) declared.set(key,value); continue; }
      for (const [key, value] of Object.entries(j)) if (typeof value === 'string' && value.length <= 512) out.set(key, value);
      if (out.size > 200000) throw new Error('Too many translation entries');
    }
  }
  return {lang: out, declared};
}
const translationKey = (e: Entry) => e.nameKey ?? e.kind + '.' + e.id.replace(':', '.').replaceAll('/', '.');
const running = new Set<string>();
export async function refreshCatalog(root: string, id: string, bridge: Pick<BridgeClient, 'hello' | 'content'>, options: {instance?: string; metadata?: string; jars?: string[]} = {}) {
  const path = catalogPath(root, id);
  if (running.has(path)) throw new Error('Catalog synchronization already running');
  running.add(path);
  try {
    const old = existsSync(path) ? load(root, id).snapshot : undefined;
    const instance = options.instance ?? 'default';
    if (old && old.instance !== instance) throw new Error('Catalog belongs to another instance; choose a new catalog ID');
    const h = await bridge.hello();
    if (h.minecraft !== '1.21.1' || h.protocol !== 1 || h.loader.toLowerCase() !== 'neoforge') throw new Error('Unsupported Bridge target');
    const imported = await translations(root, options.jars);
    const declared = new Map([...imported.declared, ...metadata(root, options.metadata)]), lang = imported.lang;
    const oldEntries = new Map(old?.entries.map(e => [entryKey(e), e]));
    const versions = new Map(h.mods.map(m => [m.id, m.version]));
    const entries: Entry[] = [], complete: string[] = [], unavailable: string[] = [];
    const scopes = CONTENT_KINDS.flatMap<{kind: ContentKind; registry?: string}>(kind => kind === 'tag' ? TAGS.map(registry => ({kind, registry})) : [{kind, registry: undefined}]);
    for (const {kind, registry} of scopes) {
      const scope = scopeOf(kind, registry);
      if (!h.server.running && !STATIC.has(kind)) { unavailable.push(scope); continue; }
      const found: Entry[] = [];
      try {
        let offset = 0, total = -1;
        while (true) {
          const p = await bridge.content(kind, { offset, limit: kind === 'tag' ? 25 : 500, registry, ...(kind === 'tag' ? {valuesLimit: 4096} : {}) });
          if (p.offset !== offset || (total >= 0 && total !== p.total) || p.items.length > 500 || p.total > 500000) throw new Error('Registry changed during synchronization');
          total = p.total;
          for (const item of p.items) {
            if (!RL.test(item.id)) throw new Error('Invalid registry ID');
            const e: Entry = { id: item.id, ns: item.id.split(':')[0], mod: item.mod, nameKey: item.nameKey, properties: item.properties, defaults: item.defaults, color: item.color, render: item.render, fluid: item.fluid, source: item.source, block: item.block, detailError: item.detailError, category: item.category, width: item.width, height: item.height, temperature: item.temperature, precipitation: item.precipitation, type: item.type, step: item.step, structures: item.structures, placement: item.placement, feature: item.feature, configuredFeature: item.configuredFeature, registry: item.registry, size: item.size, values: item.values, kind, scope, provenance: 'minecraft', ownership: item.mod === 'datapack' ? 'unknown' : 'namespace-match', modVersion: versions.get(item.mod) };
            const previous = oldEntries.get(entryKey(e));
            const semantic = declared.get(entryKey(e)) ?? (options.metadata || options.jars || previous?.modVersion !== e.modVersion ? undefined : previous?.semantic);
            const translation = lang.get(translationKey(e)) ?? (options.jars || previous?.modVersion !== e.modVersion ? undefined : previous?.translation);
            if (semantic) e.semantic = semantic;
            if (translation) e.translation = translation;
            found.push(e);
          }
          offset += p.items.length;
          if (offset >= total) break;
          if (!p.items.length) throw new Error('Incomplete registry pagination');
        }
        if (new Set(found.map(entryKey)).size !== found.length) throw new Error('Duplicate registry IDs');
        entries.push(...found); complete.push(scope);
      } catch { unavailable.push(scope); }
    }
    if (!complete.length) throw new Error('Bridge returned no complete registries; previous catalog retained');
    if (fingerprint(await bridge.hello()) !== fingerprint(h)) throw new Error('Bridge context changed during synchronization');
    // Preserve the previous catalog if a concurrent process refreshed it while we waited.
    if (existsSync(path) && load(root, id).snapshot.syncedAt !== old?.syncedAt) throw new Error('Catalog changed during synchronization; retry');
    const prev = new Set(old?.entries.filter(e => complete.includes(e.scope)).map(entryKey)), next = new Set(entries.map(entryKey));
    const mods = new Map(old?.mods.map(m => [m.id, m.version])), current = new Map(h.mods.map(m => [m.id, m.version]));
    // Keep the last known entries for unavailable scopes when no new world is open.
    // A different open world must never inherit dynamic registry contents from the previous one.
    for (const e of old?.entries ?? []) if (unavailable.includes(e.scope) && (STATIC.has(e.kind) || !h.server.running || h.server.levelName === old?.world)) entries.push({...e, stale: true});
    const s: Snapshot = { format: 1, id, instance, syncedAt: new Date().toISOString(), signature: fingerprint(h), world: h.server.levelName ?? old?.world,
      mods: h.mods.map(m => ({id:m.id,version:m.version})).sort((a,b) => a.id.localeCompare(b.id)), entries: entries.sort((a,b) => entryKey(a).localeCompare(entryKey(b))), complete, unavailable, changes: { added: [...next].filter(k => !prev.has(k)).length, removed: [...prev].filter(k => !next.has(k)).length,
        changedMods: [...new Set([...mods.keys(), ...current.keys()])].filter(k => mods.get(k) !== current.get(k)) } };
    save(root, s); return info(s);
  } finally { running.delete(path); }
}
export async function catalogStatus(root: string, id: string, bridge: Pick<BridgeClient, 'hello'>) {
  const s = load(root, id).snapshot;
  try { const changed = fingerprint(await bridge.hello()) !== s.signature; return {...info(s), online: true, stale: info(s).stale || changed}; }
  catch { return {...info(s), online: false}; }
}
function pageArgs(q: Search) {
  if (q.offset !== undefined && (!Number.isSafeInteger(q.offset) || q.offset < 0)) throw new Error('Invalid offset');
  if (q.limit !== undefined && (!Number.isSafeInteger(q.limit) || q.limit < 1)) throw new Error('Invalid limit');
  return { offset: q.offset ?? 0, limit: Math.min(100, q.limit ?? 30) };
}
export function searchCatalog(root: string, id: string, q: Search = {}) {
  const {snapshot: s, index: ix} = load(root, id), { offset, limit } = pageArgs(q);
  if (q.kind && !CONTENT_KINDS.includes(q.kind)) throw new Error('Invalid content kind');
  const pool = q.kind && (q.kind !== 'tag' || q.registry) ? ix.byScope.get(scopeOf(q.kind, q.registry)) ?? [] : s.entries;
  const namespaces: Record<string, {count: number; mod: string}> = Object.create(null);
  const tag = q.tag?.replace(/^#/, '');
  const tagEntries = tag ? (ix.byId.get(tag) ?? []).filter(e => e.kind === 'tag' && (!q.kind || e.scope === 'tag:' + q.kind)) : [];
  const members = tag ? new Set(tagEntries.flatMap(e => (e.values ?? []).map(id => registryAlias(e.scope.slice(4)) + '/' + id))) : null;
  const hits = pool.filter(e => {
    if (q.kind && e.kind !== q.kind) return false;
    const f = namespaces[e.ns] ?? {count: 0, mod: e.mod}; f.count++; namespaces[e.ns] = f;
    return (!q.ns || e.ns === q.ns) && (!q.mod || e.mod === q.mod) &&
      (!q.q || (e.id + ' ' + (e.translation ?? '') + ' ' + JSON.stringify(e.semantic ?? {})).toLowerCase().includes(q.q.toLowerCase())) &&
      (!members || members.has(e.kind + '/' + e.id)) && (!q.property || !!e.properties?.[q.property] && (!q.value || e.properties[q.property].includes(q.value)));
  });
  return { kind: q.kind, offset, limit, total: hits.length, namespaces, items: hits.slice(offset, offset + limit).map(e => e.values ? {...e, values: e.values.slice(0, 12)} : e),
    status: info(s), ...(tag && (!tagEntries.length || tagEntries.some(e => (e.size ?? 0) > (e.values?.length ?? 0))) ? { warning: 'Tag membership unavailable or truncated; results may be incomplete.' } : {}) };
}
export function listMods(root: string, id: string, q: Search = {}) {
  const s = load(root, id).snapshot, {offset, limit} = pageArgs(q);
  const mods = s.mods.filter(m => !q.q || m.id.includes(q.q));
  return {offset, limit, total: mods.length, items: mods.slice(offset, offset + limit), status: info(s)};
}
export function modSummary(root: string, id: string, mod: string) {
  const s = load(root, id).snapshot, entries = s.entries.filter(e => e.mod === mod);
  const counts: Record<string, number> = Object.create(null);
  for (const e of entries) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  return { mod, version: s.mods.find(m => m.id === mod)?.version, namespaces: [...new Set(entries.map(e => e.ns))], counts, status: info(s) };
}
export function getContent(root: string, id: string, kind: ContentKind, ref: string, registry?: string, offset = 0, limit = 100) {
  if (!CONTENT_KINDS.includes(kind) || typeof ref !== 'string') throw new Error('Invalid content lookup');
  const {snapshot: s, index: ix} = load(root, id);
  const item = (ix.byId.get(ref.replace(/^#/, '')) ?? []).find(e => e.scope === scopeOf(kind, registry));
  const page = pageArgs({offset, limit});
  return { item: item ? {...item, ...(item.values ? {values: item.values.slice(page.offset, page.offset + page.limit), valueOffset: page.offset, capturedValues: item.values.length} : {})} : null, status: info(s), ...(!item ? {warning: 'ID not present in cached snapshot; synchronize to verify'} : {}) };
}
export interface Reference { id: string; kind: ContentKind; registry?: string; category?: string }
export function validateRefs(root: string, id: string, refs: Reference[], freshStatic = false) {
  if (!Array.isArray(refs) || refs.length > 100) throw new Error('At most 100 references per request');
  const {snapshot: s, index: ix} = load(root, id);
  return refs.map(r => {
    const result = (level: string, message: string) => ({ ...r, level, message });
    if (!r || typeof r.id !== 'string' || !CONTENT_KINDS.includes(r.kind)) return result('error', 'Invalid reference');
    let parsed: ReturnType<typeof parseBlockState>;
    try { parsed = parseBlockState(r.id.replace(/^#/, '')); } catch { return result('error', 'Invalid blockstate'); }
    if (!RL.test(parsed.id) || (parsed.properties && r.kind !== 'block') || (r.id.startsWith('#') && r.kind !== 'tag')) return result('error', 'Invalid resource ID/blockstate');
    const scope = scopeOf(r.kind, r.registry);
    if (r.category && !(MOB_CATEGORIES as readonly string[]).includes(r.category)) return result('error', 'Invalid natural category');
    const props = r.id.indexOf('[');
    if (props >= 0 && r.kind !== 'block') return result('error', 'Only blocks have blockstates');
    if (props >= 0) {
      const fields = r.id.slice(props+1,-1).split(',').map(x=>x.trim());
      if (fields.some(x=>!x) || new Set(fields.map(x=>x.split('=')[0].trim())).size !== fields.length) return result('error', 'Invalid/duplicate blockstate property');
    }
    const e = (ix.byId.get(parsed.id) ?? []).find(x => x.scope === scope);
    const verified = freshStatic && !stale(s) && STATIC.has(r.kind) && s.complete.includes(scope) && !e?.stale;
    if (!e) return result(verified ? 'error' : 'warning', s.complete.includes(scope) ? 'Not present in cached snapshot; refresh before assuming absence' : 'Registry unavailable in catalog');
    for (const [k,v] of Object.entries(parsed.properties ?? {})) if (!e.properties?.[k]?.includes(v)) return result(verified && !e.detailError ? 'error' : 'warning', 'Blockstate not verified by cached snapshot: ' + k + '=' + v);
    if (r.category && e.category !== r.category) return result(verified && !!e.category ? 'error' : 'warning', 'Natural category differs or is unknown in snapshot');
    return result(stale(s) || e.stale ? 'warning' : 'ok', stale(s) || e.stale ? 'Present in stale snapshot' : 'Present in registry snapshot');
  });
}
/** Reuse typed project references and resolve resource IDs with an unambiguous catalog match. */
export function attachCatalogRefs(root: string, id: string, p: Project): Project {
  const {index: ix} = load(root, id), refs: Record<string, ContentRef> = {...p.contentRefs};
  const assign = (rl: string, e: Entry) => {
    if (rl.startsWith(p.meta.namespace + ':')) return;
    refs[rl] = { kind: e.kind, mod: e.mod === 'datapack' ? e.ns : e.mod, modVersion: e.modVersion, properties: e.properties, category: e.category, color: e.color, render: e.render, catalog: id, registry: e.registry, ownership: e.ownership };
  };
  for (const r of moddedRefs(p)) {
    const e = (ix.byId.get(r.id) ?? []).find(e => e.kind === r.kind);
    if (e) assign(r.id, e);
  }
  const typed = (value: unknown, kind: ContentKind, registry?: string) => {
    if (typeof value !== 'string') return;
    const rl = value.replace(/^#/, '').split('[')[0];
    const scope = value.startsWith('#') ? scopeOf('tag', registry ?? kind) : scopeOf(kind);
    const entry = (ix.byId.get(rl) ?? []).find(e => e.scope === scope);
    if (entry) assign(rl, entry);
  };
  for (const b of projectBiomes(p)) {
    if (Array.isArray(b.json.features)) for (const step of b.json.features) {
      if (Array.isArray(step)) step.forEach(f => typed(f, 'placed_feature'));
      else typed(step, 'placed_feature');
    }
    if (b.json.spawners && typeof b.json.spawners === 'object') for (const group of Object.values(b.json.spawners)) {
      if (Array.isArray(group)) group.forEach(e => typed(e?.type, 'entity'));
    }
  }
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      const rl = value.replace(/^#/, '').split('[')[0];
      const matches = (ix.byId.get(rl) ?? []).filter(e => value.startsWith('#') ? e.kind === 'tag' : e.kind !== 'tag');
      if (matches.length === 1 && (!refs[rl] || refs[rl].catalog === id)) assign(rl, matches[0]);
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') { const o = value as Record<string, unknown>; typed(o.Name, 'block'); Object.values(o).forEach(visit); }
  };
  visit(p.dimensions); visit(p.resources);
  for (const key of ['ores', 'vegetation', 'structures', 'mob_spawns']) visit(p.modules[key]);
  return {...p, contentRefs: refs};
}

/** Only registry facts and declared semantics cross the portable exchange boundary. */
export function portableCatalog(root:string,id:string,mods:string[],registries:string[],dimensions:string[]) {
  const s=load(root,id).snapshot;
  const entries=s.entries.filter(e=>(!mods.length||mods.includes(e.mod))&&
    (!registries.length||registries.includes(e.scope)||registries.includes(e.kind))&&
    (e.kind!=='dimension'||!dimensions.length||dimensions.includes(e.id)));
  const content=entries.map(({id,kind,mod,modVersion,registry,properties,defaults,category,semantic,translation,stale})=>
    ({id,kind,mod,modVersion,registry,properties,defaults,category,semantic,translation,stale}));
  // A metadata author can paste a local path or credential into a description.
  // Infrastructure fields are excluded above; omit sensitive-looking free text too.
  const privateText=/(?:[a-z]:[\\/]|\\\\|(?:^|\s)(?:~?\/)[^\s]+|bearer\s+\S+|(?:token|api[_-]?key|password|secret)\s*[:=]\s*\S+|(?:gh[pousr]_|github_pat_|sk-)[a-z0-9_-]{8,})/i;
  const safe=JSON.parse(JSON.stringify(content,(_key,value)=>typeof value==='string'&&privateText.test(value)?undefined:value));
  return {id,syncedAt:s.syncedAt,stale:info(s).stale,unavailable:s.unavailable,entries:safe};
}
