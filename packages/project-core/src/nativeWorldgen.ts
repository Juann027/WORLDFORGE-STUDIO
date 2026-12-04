// 1.3 Lossless Worldgen: linha de base nativa (texto original de cada JSON importado), classificação de procedência,
// diff original × atual, reversão, exportações seletivas e verificação de ida-e-volta. Determinístico, sem IA.
import { isObject, stringifyResource, getAt, type JsonPath } from '@worldforge/worldgen';
import { sha256 } from './sha256';
import { resourceSha, worldgenKindOf, analyzeWorldgen, baselineOf } from './worldgenImport';
import { buildResources, minecraftExport, effectiveDependencies, GENERATOR, type Binaries, type FileMap } from './exports';
import { createProject, serializeProject } from './project';
import { importEntries, type ImportEntry, type ImportReport } from './importers';
import { TARGET, type Project } from './schema';

export type ResourceStatus = 'native' | 'modified' | 'added' | 'generated' | 'removed';
export const STATUS_LABELS: Record<ResourceStatus, string> = {
  native: 'nativo (importado, sem transformação)', modified: 'modificado pelo usuário', added: 'adicionado no projeto', generated: 'gerado pelo WorldForge', removed: 'removido (existia no original)',
};
export interface ResourceChange { path: string; kind: string | null; id: string | null; status: ResourceStatus; sha256?: string; baseSha256?: string; bytesSha256?: string; editable: string[]; preserved: string[] }

/** Procedência de cada recurso exportado (e dos removidos) em relação à linha de base nativa. */
export function changeSet(p: Project, built: Record<string, string> = buildResources(p)): ResourceChange[] {
  const base = baselineOf(p);
  const analysis = new Map(analyzeWorldgen(p).map((e) => [e.path, e]));
  const out: ResourceChange[] = [];
  for (const path of [...new Set([...Object.keys(built), ...Object.keys(base)])].sort()) {
    const k = worldgenKindOf(path), b = base[path], a = analysis.get(path);
    const common = { path, kind: k?.kind ?? null, id: k?.id ?? null, editable: a?.editable ?? [], preserved: a?.unsupported ?? [] };
    if (!(path in built)) { if (b) out.push({ ...common, status: 'removed', baseSha256: b.sha256, bytesSha256: b.bytesSha256 }); continue; }
    const sha = sha256(built[path]);
    if (b) out.push({ ...common, status: sha === b.bytesSha256 || resourceSha(JSON.parse(built[path])) === b.sha256 ? 'native' : 'modified', sha256: sha, baseSha256: b.sha256, bytesSha256: b.bytesSha256 });
    else out.push({ ...common, status: path in p.resources ? 'added' : 'generated', sha256: sha });
  }
  return out;
}

/** Mudança estrutural com caminho em lista (arrays por índice; listas de tamanho diferente = substituição). */
export interface JsonChange { path: JsonPath; op: 'add' | 'remove' | 'modify'; before?: unknown; after?: unknown }
export function jsonChanges(a: unknown, b: unknown, path: JsonPath = []): JsonChange[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (isObject(a) && isObject(b)) {
    const out: JsonChange[] = [];
    for (const k of Object.keys(a)) if (!(k in b)) out.push({ path: [...path, k], op: 'remove', before: a[k] }); else out.push(...jsonChanges(a[k], b[k], [...path, k]));
    for (const k of Object.keys(b)) if (!(k in a)) out.push({ path: [...path, k], op: 'add', after: b[k] });
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.flatMap((x, i) => jsonChanges(x, b[i], [...path, i]));
  return [{ path, op: 'modify', before: a, after: b }];
}

/** Original × atual de um recurso (null se não houver linha de base). */
export function resourceDiff(p: Project, path: string): { original: unknown; current: unknown; changes: JsonChange[] } | null {
  const b = baselineOf(p)[path];
  if (!b) return null;
  const original = JSON.parse(b.text), current = p.resources[path];
  return { original, current, changes: current === undefined ? [{ path: [], op: 'remove', before: original }] : jsonChanges(original, current) };
}

/** Restaura o original importado (desfaz modificações/remoção). */
export function revertResource(p: Project, path: string): Project {
  const b = baselineOf(p)[path];
  if (!b) throw new Error(`Sem original importado para ${path}.`);
  return { ...p, resources: { ...p.resources, [path]: JSON.parse(b.text) } };
}

/** Importação perdeu algo? Compara cada arquivo original com o exportado (semântica JSON; bytes quando inalterado). */
export function verifyRoundTrip(p: Project, originals: Record<string, string>): { path: string; ok: boolean; identicalBytes: boolean; message?: string }[] {
  const built = buildResources(p);
  return Object.entries(originals).filter(([k]) => k.endsWith('.json') && k.startsWith('data/')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, text]) => {
    if (!(path in built)) return { path, ok: false, identicalBytes: false, message: 'ausente na exportação' };
    const same = JSON.stringify(JSON.parse(text)) === JSON.stringify(JSON.parse(built[path]));
    return { path, ok: same, identicalBytes: built[path] === text, ...(same ? {} : { message: 'conteúdo diverge' }) };
  });
}

// ---------------------------------------------------------------- exportações seletivas

export const EXPORT_MODES = ['datapack', 'modified', 'mod', 'patch'] as const;
export type ExportMode = (typeof EXPORT_MODES)[number];
export const EXPORT_MODE_LABELS: Record<ExportMode, string> = {
  datapack: 'Datapack completo', modified: 'Só recursos modificados (pacote Delta aplicável com hash/rollback)', mod: 'Diretório de recursos do mod consumidor (src/main/resources)', patch: 'Patch portátil (worldforge-patch para IA/revisão)',
};

const baselineHash = (p: Project) => sha256(JSON.stringify(Object.entries(baselineOf(p)).map(([k, v]) => [k, v.bytesSha256]).sort()));

/**
 * Exportação por modo. `modified` = pacote no formato worldforge-delta (base = arquivos originais, por bytes) → aplicável
 * com `wf plan-apply/apply/rollback` e o diálogo Aplicar (conflito se o consumidor divergir do original).
 */
export function selectiveExport(p: Project, mode: ExportMode, binaries: Binaries = {}): { files: FileMap; changes: ResourceChange[] } {
  const built = buildResources(p);
  const changes = changeSet(p, built);
  const touched = changes.filter((c) => c.status !== 'native');
  if (mode === 'datapack') return { files: minecraftExport(p, binaries), changes };
  if (mode === 'mod') {
    const files: FileMap = {};
    for (const [k, v] of Object.entries(built)) files[`src/main/resources/${k}`] = v;
    files['worldforge-changes.json'] = stringifyResource({ kind: 'worldforge-change-report', formatVersion: 1, generator: GENERATOR, target: TARGET, changes: touched.map(({ editable: _e, preserved: _p, ...c }) => c) });
    return { files, changes };
  }
  if (mode === 'patch') return { files: { [`${p.meta.namespace}.patch.json`]: stringifyResource(patchFromChanges(p, built, touched)) }, changes };
  const operations = touched.map((c) => c.status === 'removed' ? { op: 'remove' as const, path: c.path, baseSha256: c.bytesSha256! }
    : c.status === 'modified' ? { op: 'modify' as const, path: c.path, baseSha256: c.bytesSha256!, sha256: c.sha256! }
    : { op: 'add' as const, path: c.path, sha256: c.sha256! });
  const manifest = {
    kind: 'worldforge-delta', formatVersion: 1, generator: GENERATOR, target: TARGET,
    base: { revision: 0, sha256: baselineHash(p), source: 'native-baseline' },
    current: { revision: p.meta.revision, sha256: sha256(serializeProject(p)) },
    namespace: p.meta.namespace,
    destinations: { mod: 'src/main/resources/', datapack: `<mundo>/datapacks/${p.meta.namespace}/` },
    changes: touched.map((c) => ({ op: c.status, path: c.path })),
    operations,
    unchangedFiles: changes.filter((c) => c.status === 'native').length,
    dependencies: effectiveDependencies(p),
    constraints: ['Só recursos aprovados: arquivos nativos inalterados não são tocados.', 'MODIFY/REMOVE exigem que o arquivo do consumidor tenha baseSha256 (o original importado); divergência = conflito, nada é escrito.'],
    validation: ['wf plan-apply <pacote> <consumidor> → revisar → wf apply … --expect-plan <sha> (backup + ledger; desfazer: wf rollback).'],
    unsupported: [],
  };
  const files: FileMap = {
    'manifest.json': stringifyResource(manifest),
    'CHANGES.md': ['# Recursos modificados', '', ...touched.map((c) => `- ${c.status.toUpperCase()} \`${c.path}\``), ...(touched.length ? [] : ['Nenhuma modificação em relação ao original importado.']), ''].join('\n'),
  };
  for (const o of operations) if (o.op !== 'remove') files[`files/${o.path}`] = built[o.path];
  return { files, changes };
}

/** Patch portátil equivalente às mudanças (set nos campos alterados; create/delete de arquivos), com base por recurso. */
export function patchFromChanges(p: Project, built: Record<string, string>, touched: ResourceChange[]) {
  const base = baselineOf(p);
  const ops: Record<string, unknown>[] = [];
  const baseShas: Record<string, string> = {};
  for (const c of touched) {
    if (c.status === 'removed') { ops.push({ op: 'delete', resource: c.path }); baseShas[c.path] = base[c.path].sha256; continue; }
    const cur = JSON.parse(built[c.path]);
    if (c.status === 'modified') {
      baseShas[c.path] = base[c.path].sha256;
      for (const ch of jsonChanges(JSON.parse(base[c.path].text), cur)) ops.push(ch.op === 'remove' ? { op: 'remove', resource: c.path, path: ch.path } : { op: 'set', resource: c.path, path: ch.path, value: ch.after });
    } else ops.push({ op: 'create', resource: c.path, value: cur });
  }
  return { format: 'worldforge-patch', version: 1, target: { minecraft: TARGET.minecraft, loader: TARGET.loader }, namespace: p.meta.namespace, base: baseShas, ops };
}

/** Valor original num caminho (para comparação lado a lado). */
export function originalAt(p: Project, path: string, at: JsonPath): unknown {
  const b = baselineOf(p)[path];
  return b ? getAt(JSON.parse(b.text), at) : undefined;
}

/** Caminho lógico provável de um JSON avulso (dimension, biome, noise_settings…) pelo conteúdo. */
export function guessWorldgenPath(json: unknown, fileName: string, namespace: string): string | null {
  if (!isObject(json)) return null;
  const id = fileName.replace(/\.json$/i, '').toLowerCase().replace(/[^a-z0-9_./-]/g, '_');
  const at = (folder: string) => `data/${namespace}/${folder}/${id}.json`;
  if (isObject(json.generator) && 'type' in json) return at('dimension');
  if ('noise_router' in json || 'surface_rule' in json) return at('worldgen/noise_settings');
  if ('effects' in json && ('features' in json || 'spawners' in json || 'temperature' in json)) return at('worldgen/biome');
  if ('feature' in json && Array.isArray(json.placement)) return at('worldgen/placed_feature');
  if ('type' in json && 'config' in json && isObject(json.config) && 'probability' in json.config) return at('worldgen/configured_carver');
  if ('type' in json && 'config' in json) return at('worldgen/configured_feature');
  if ('firstOctave' in json && Array.isArray(json.amplitudes)) return at('worldgen/noise');
  if ('ultrawarm' in json || 'logical_height' in json) return at('dimension_type');
  if (typeof json.type === 'string' && /^(minecraft:)?(add|mul|min|max|noise|spline|y_clamped_gradient|interpolated|squeeze|range_choice|clamp|cache_2d|flat_cache|abs|shifted_noise|old_blended_noise)$/.test(json.type)) return at('worldgen/density_function');
  return null;
}

/** Projeto novo a partir de worldgen existente (datapack/pasta de recursos/ZIP já expandido), sem dimensão inicial. */
export function projectFromWorldgen(entries: ImportEntry[], o: { id: string; name: string; namespace: string; source: string; hint?: 'zip' | 'folder' | 'jar' }): ImportReport {
  const empty = { ...createProject({ id: o.id, name: o.name, namespace: o.namespace }), dimensions: [] };
  return importEntries(empty, entries, o.source, o.hint ?? 'folder');
}
