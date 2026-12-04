// 1.3: contexto compacto para IA — só os recursos pedidos + o fechamento de dependências do projeto + hashes de base e
// esquemas. Basta para escrever um worldforge-patch sem acessar o repositório do mod consumidor.
import { DENSITY_NODE_SPECS, densityComponents, getAt, isObject, isValidRL } from '@worldforge/worldgen';
import { isTerrainDimension, isImportedDimension } from './dimensions';
import { importedDimensionResources, resourceSha, worldgenKindOf } from './worldgenImport';
import { changeSet } from './nativeWorldgen';
import { PATCH_SCHEMA, resourcePath } from './worldgenPatch';
import { TARGET, type Project } from './schema';

const KIND_FOLDERS = ['worldgen/density_function', 'worldgen/noise', 'worldgen/placed_feature', 'worldgen/configured_feature', 'worldgen/configured_carver', 'worldgen/biome', 'worldgen/noise_settings', 'dimension_type', 'worldgen/structure', 'worldgen/structure_set', 'worldgen/template_pool', 'worldgen/processor_list'];

/** Recursos do projeto que um ID pode nomear (density_function, noise, feature, carver, bioma…). Tags "#ns:id" → tags/*. */
export function resolveIdInProject(p: Project, raw: string): string[] {
  const tag = raw.startsWith('#');
  const id = raw.replace(/^#/, '').split('[')[0];
  if (!isValidRL(id) || !id.includes(':')) return [];
  const [ns, path] = id.split(':');
  if (tag) return Object.keys(p.resources).filter((k) => k.startsWith(`data/${ns}/tags/`) && k.endsWith(`/${path}.json`));
  return KIND_FOLDERS.map((f) => `data/${ns}/${f}/${path}.json`).filter((k) => k in p.resources);
}

function refsOf(json: unknown, out: Set<string>) {
  if (typeof json === 'string') { if (/^#?[a-z0-9_.-]+:[a-z0-9_./-]+/.test(json)) out.add(json); return; }
  if (Array.isArray(json)) json.forEach((x) => refsOf(x, out));
  else if (isObject(json)) for (const v of Object.values(json)) refsOf(v, out);
}

/** Alvos aceitos: caminho lógico, @kind/ns:id, "dimension:<id>" (dimensão + type + noise_settings), "biome:<id>". */
export function contextTargets(p: Project, targets: string[]): string[] {
  const out: string[] = [];
  for (const t of targets) {
    if (t.startsWith('dimension:')) {
      const d = p.dimensions.find((x) => x.id === t.slice(10));
      if (!d) throw new Error(`Dimensão inexistente: ${t}`);
      if (isImportedDimension(d)) { const r = importedDimensionResources(p, d.preset.source); out.push(...[r.dimension, r.dimensionType, r.noiseSettings].filter((x): x is string => !!x)); }
      continue;
    }
    if (t.startsWith('biome:')) { out.push(resourcePath(`@biome/${t.slice(6)}`)); continue; }
    out.push(resourcePath(t));
  }
  for (const k of out) if (!(k in p.resources)) throw new Error(`Recurso ausente no projeto: ${k}`);
  return [...new Set(out)];
}

/**
 * Contexto compacto: recursos-alvo completos, dependências do projeto (até `depth` níveis) completas ou resumidas,
 * IDs externos só listados, sha256 de base, procedência e esquemas mínimos (patch + tipos de density function).
 */
export function worldgenContext(p: Project, targets: string[], o: { depth?: number; maxBytes?: number; schema?: boolean } = {}) {
  // 1.4: "alvo#/json/pointer" devolve só esse trecho do recurso (sha256 continua sendo do recurso inteiro, para "base").
  const focus = new Map<string, string>();
  targets = targets.map((t) => { const i = t.indexOf('#/'); if (i < 0) return t; const r = contextTargets(p, [t.slice(0, i)]); for (const x of r) focus.set(x, t.slice(i + 1)); return t.slice(0, i); });
  const roots = contextTargets(p, targets);
  const depth = o.depth ?? 2, maxBytes = o.maxBytes ?? 200_000;
  const included = new Map<string, number>(roots.map((r) => [r, 0]));
  const external = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const path = queue.shift()!, level = included.get(path)!;
    const refs = new Set<string>(); refsOf(p.resources[path], refs);
    for (const r of refs) {
      const hits = resolveIdInProject(p, r);
      if (!hits.length) { if (!r.startsWith('minecraft:') && !r.startsWith('#minecraft:')) external.add(r); continue; }
      for (const h of hits) if (!included.has(h) && level < depth) { included.set(h, level + 1); queue.push(h); }
    }
  }
  const status = new Map(changeSet(p).map((c) => [c.path, c.status]));
  let bytes = 0;
  const resources = [...included.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, level]) => {
    const ptr = level === 0 ? focus.get(path) : undefined;
    const json = ptr ? getAt(p.resources[path], ptr.split('/').slice(1).map((x) => (/^\d+$/.test(x) ? Number(x) : x))) : p.resources[path];
    const size = JSON.stringify(json ?? null).length;
    const full = level === 0 || bytes + size <= maxBytes;
    if (full) bytes += size;
    const k = worldgenKindOf(path);
    const extra: Record<string, unknown> = {};
    if (k?.kind === 'noise_settings') extra.components = densityComponents(getAt(json, ['noise_router', 'final_density'])).components.map((c) => ({ index: c.index, label: c.label, kind: c.kind, combine: c.combine, path: ['noise_router', 'final_density', ...c.path], yMin: c.yMin, yMax: c.yMax, noises: c.noises }));
    return { path, ref: k ? `@${k.kind}/${k.id}` : path, role: level === 0 ? 'target' : 'dependency', status: status.get(path) ?? 'added', sha256: resourceSha(p.resources[path]), ...(ptr ? { pointer: ptr } : {}), ...extra, ...(full ? { json } : { omitted: `${size} bytes (acima do limite; peça este recurso como alvo)` }) };
  });
  const generatedDims = p.dimensions.filter(isTerrainDimension).filter((d) => targets.includes(`dimension:${d.id}`)).map((d) => ({ id: d.id, preset: d.preset.type, params: d.preset.params }));
  return {
    format: 'worldforge-worldgen-context', version: 1, target: TARGET, namespace: p.meta.namespace,
    instructions: 'Responda com um worldforge-patch v1 (ver schema). Copie "base" = {path: sha256} dos recursos que editar. Não reescreva recursos inteiros para mudar um campo; não toque em recursos não citados.',
    resources, ...(generatedDims.length ? { generatedDimensions: generatedDims } : {}),
    externalRefs: [...external].sort(),
    ...(o.schema === false ? { schema: 'omitido: list_operations (detail=<op>) dá as assinaturas' } : { schema: { patch: PATCH_SCHEMA, densityTypes: DENSITY_NODE_SPECS.map((s) => `${s.type}(${s.args.map((a) => a.key).join(',')})`) } }),
  };
}

/** Componentes de terreno de uma dimensão (MCP/CLI/UI). */
export function densityComponentsOf(p: Project, dimensionId: string) {
  const d = p.dimensions.find((x) => x.id === dimensionId);
  if (!d) throw new Error(`Dimensão inexistente: ${dimensionId}`);
  if (isTerrainDimension(d)) return { kind: 'generated', preset: d.preset.type, components: d.preset.params.components ?? [] };
  if (!isImportedDimension(d)) throw new Error('Preset não suportado');
  const ns = importedDimensionResources(p, d.preset.source).noiseSettings;
  if (!ns) return { kind: 'imported', components: [], warning: 'noise_settings externo (não está no projeto)' };
  const r = densityComponents(getAt(p.resources[ns], ['noise_router', 'final_density']));
  return { kind: 'imported', resource: ns, wrappers: r.wrappers, components: r.components.map((c) => ({ ...c, path: ['noise_router', 'final_density', ...c.path], params: c.params.map((x) => ({ ...x, path: ['noise_router', 'final_density', ...x.path] })) })) };
}
