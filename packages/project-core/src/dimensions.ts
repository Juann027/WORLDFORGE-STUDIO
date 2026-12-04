import { DIMENSION_TYPE_FIELDS, DIMENSION_TYPE_PRESETS, buildDimensionType, dimensionTypeWarnings, parseRL, validateDimensionTypeJson, TERRAIN_PRESETS, isTerrainPreset, terrainReferencedIds, terrainNoiseIds, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';
import type { DimensionDef, ImportedPreset, Project, TerrainPreset } from './schema';
import { getPath, setPath } from './biomes';
import { importedDimensionResources } from './worldgenImport';

export type TerrainDimension = DimensionDef & { preset: TerrainPreset };
export type ImportedDimension = DimensionDef & { preset: ImportedPreset };

export const isTerrainDimension = (d: DimensionDef): d is TerrainDimension => isTerrainPreset(d.preset.type);
export const isImportedDimension = (d: DimensionDef): d is ImportedDimension => d.preset.type === 'worldforge:imported';

export function dimensionSeed(d: DimensionDef): string {
  return isTerrainDimension(d) ? d.preset.params.seed : isImportedDimension(d) ? d.preset.seed : '0';
}

export function presetLabel(d: DimensionDef): string {
  return isTerrainDimension(d) ? TERRAIN_PRESETS[d.preset.type].label : isImportedDimension(d) ? 'importada' : d.preset.type;
}

/** Blocos/biomas usados pelo worldgen GERADO (dimensões importadas ficam como JSON preservado). */
export function dimensionReferencedIds(d: DimensionDef): { blocks: string[]; biomes: string[] } {
  return isTerrainDimension(d) ? terrainReferencedIds(d.preset.type, d.preset.params) : { blocks: [], biomes: [] };
}

export function dimensionNoiseIds(d: DimensionDef): string[] {
  return isTerrainDimension(d) ? terrainNoiseIds(d.preset.type, d.id, d.preset.params) : [];
}

/** Troca o preset mantendo seed, alturas, blocos e biomas (parâmetros compartilhados); o resto vem do novo padrão. */
export function switchTerrainPreset(d: TerrainDimension, type: TerrainPresetType): TerrainDimension {
  const keep: (keyof TerrainParams)[] = ['seed', 'minY', 'height', 'surfaceBlock', 'subsurfaceBlock', 'stoneBlock', 'beachBlock', 'seabedBlock', 'fluidBlock', 'oceanBiome', 'caves', 'caveScale', 'caveThreshold', 'extraBiomes', 'climateScale', 'transitionBiome', 'transitionWidth', 'layers', 'relief', 'climate', 'dimensionType'];
  const params = structuredClone(TERRAIN_PRESETS[type].defaults) as TerrainParams;
  for (const k of keep) (params as unknown as Record<string, unknown>)[k] = structuredClone(d.preset.params[k]);
  if (!TERRAIN_PRESETS[type].hasOcean) params.extraBiomes = params.extraBiomes.filter((b) => b.zone === 'land');
  return { ...d, preset: { type, version: d.preset.version, params } };
}

// ---------------------------------------------------------------- Dimension Properties (0.8.4)
const typeIdOf = (ref: unknown) => (typeof ref !== 'string' ? null : ref.includes(':') ? ref : `minecraft:${ref}`);
const typePath = (id: string) => { const { namespace, path } = parseRL(id); return `data/${namespace}/dimension_type/${path}.json`; };

/** dimension_type usado pela dimensão: ID, caminho no projeto (importadas) e se é gerado pelo preset. */
export function dimensionTypeRef(p: Project, d: DimensionDef): { id: string | null; path: string | null; generated: boolean } {
  if (isTerrainDimension(d)) return { id: d.id, path: null, generated: true };
  if (!isImportedDimension(d)) return { id: null, path: null, generated: false };
  const id = typeIdOf(getPath(p.resources[d.preset.source], ['type']));
  return { id, path: id && typePath(id) in p.resources ? typePath(id) : null, generated: false };
}

/** Dimensões do projeto que usam este dimension_type (presets geram o próprio, com o ID da dimensão). */
export function dimensionTypeUsers(p: Project, typeId: string): string[] {
  return p.dimensions.filter((d) => dimensionTypeRef(p, d).id === typeId).map((d) => d.id);
}

/** JSON efetivo do dimension_type (preset: gerado; importada: recurso do projeto; externo: undefined). */
export function effectiveDimensionType(p: Project, d: DimensionDef): Record<string, unknown> | undefined {
  if (isTerrainDimension(d)) return buildDimensionType(d.preset.params.minY, d.preset.params.height, d.preset.params.dimensionType);
  const r = dimensionTypeRef(p, d);
  return r.path ? (p.resources[r.path] as Record<string, unknown>) : undefined;
}

const mapDim = (p: Project, dimId: string, f: (d: TerrainDimension) => TerrainDimension): Project => ({ ...p, dimensions: p.dimensions.map((x) => (x.id === dimId && isTerrainDimension(x) ? f(x) : x)) });

/** Define (ou remove, com undefined) um campo. Preset: override (min_y/height vêm do terreno). Importada: edita o JSON
 * preservando o resto; min_y/height também atualizam noise.min_y/height do noise_settings do projeto (sincronia). */
export function setDimensionTypeField(p: Project, dimId: string, key: string, value: unknown): Project {
  const d = p.dimensions.find((x) => x.id === dimId);
  if (!d) return p;
  if (isTerrainDimension(d)) {
    if (key === 'min_y' || key === 'height') return mapDim(p, dimId, (x) => ({ ...x, preset: { ...x.preset, params: { ...x.preset.params, [key === 'min_y' ? 'minY' : 'height']: value as number } } }));
    return mapDim(p, dimId, (x) => { const o = { ...x.preset.params.dimensionType }; if (value === undefined) delete o[key]; else o[key] = value; return { ...x, preset: { ...x.preset, params: { ...x.preset.params, dimensionType: o } } }; });
  }
  const r = dimensionTypeRef(p, d);
  if (!r.path || !isImportedDimension(d)) return p;
  const resources = { ...p.resources, [r.path]: setPath(p.resources[r.path], [key], value) };
  if (key === 'min_y' || key === 'height') {
    const ns = importedDimensionResources(p, d.preset.source).noiseSettings;
    if (ns) resources[ns] = setPath(resources[ns], ['noise', key], value);
  }
  return { ...p, resources };
}

/** Aplica um preset de propriedades: só campos do dimension_type (nunca terreno, biomas, materiais, min_y/height/logical_height). */
export function applyDimensionTypePreset(p: Project, dimId: string, preset: string): Project {
  const pr = DIMENSION_TYPE_PRESETS[preset];
  if (!pr) return p;
  let q = p;
  for (const f of DIMENSION_TYPE_FIELDS) {
    if (f.key === 'min_y' || f.key === 'height' || f.key === 'logical_height') continue;
    q = setDimensionTypeField(q, dimId, f.key, structuredClone(pr.values[f.key]));
  }
  return q;
}

function freeTypeId(p: Project, ns: string, base: string): string {
  let id = `${ns}:${base}`, n = 2;
  while (typePath(id) in p.resources || p.dimensions.some((d) => isTerrainDimension(d) && d.id === id)) id = `${ns}:${base}_${n++}`;
  return id;
}
const pointTo = (p: Project, d: DimensionDef, typeId: string, resources: Project['resources']): Project =>
  isImportedDimension(d) ? { ...p, resources: { ...resources, [d.preset.source]: setPath(resources[d.preset.source], ['type'], typeId) } } : p;

/** Cópia independente do dimension_type (compartilhado) só para esta dimensão importada. */
export function duplicateDimensionType(p: Project, dimId: string): { project: Project; typeId: string } {
  const d = p.dimensions.find((x) => x.id === dimId);
  const r = d && dimensionTypeRef(p, d);
  if (!d || !isImportedDimension(d) || !r?.path) throw new Error('Só dimensões importadas com dimension_type no projeto podem ser duplicadas.');
  const id = freeTypeId(p, parseRL(d.id).namespace, `${parseRL(d.id).path}_type`);
  return { project: pointTo(p, d, id, { ...p.resources, [typePath(id)]: structuredClone(p.resources[r.path]) }), typeId: id };
}

/** Dimensão importada com dimension_type externo (vanilla/mod): cria um próprio (valores Overworld do WorldForge, altura do noise_settings). */
export function createOwnDimensionType(p: Project, dimId: string): { project: Project; typeId: string } {
  const d = p.dimensions.find((x) => x.id === dimId);
  if (!d || !isImportedDimension(d)) throw new Error('Só dimensões importadas.');
  const ns = importedDimensionResources(p, d.preset.source).noiseSettings;
  const n = ns ? p.resources[ns] : undefined;
  const minY = Number(getPath(n, ['noise', 'min_y']) ?? -64), height = Number(getPath(n, ['noise', 'height']) ?? 384);
  const id = freeTypeId(p, p.meta.namespace, parseRL(d.id).path);
  return { project: pointTo(p, d, id, { ...p.resources, [typePath(id)]: buildDimensionType(minY, height, {}) }), typeId: id };
}

/** Problemas das propriedades dimensionais (codec, sincronia de altura, compartilhamento). */
export function validateDimensionProperties(p: Project, d: DimensionDef): { level: 'error' | 'warning'; message: string }[] {
  const out: { level: 'error' | 'warning'; message: string }[] = [];
  const r = dimensionTypeRef(p, d);
  if (!r.id) return out;
  const users = dimensionTypeUsers(p, r.id);
  if (users.length > 1) out.push({ level: 'warning', message: `dimension_type ${r.id} compartilhado por ${users.join(', ')}: editar afeta todas.` });
  const eff = effectiveDimensionType(p, d);
  if (eff) for (const m of dimensionTypeWarnings(eff)) out.push({ level: 'warning', message: `dimension_type: ${m}` });
  if (!isImportedDimension(d) || !r.path) return out;
  for (const m of validateDimensionTypeJson(p.resources[r.path])) out.push({ level: 'error', message: `dimension_type: ${m}` });
  const ns = importedDimensionResources(p, d.preset.source).noiseSettings;
  if (ns) for (const k of ['min_y', 'height']) {
    const a = getPath(p.resources[r.path], [k]), b = getPath(p.resources[ns], ['noise', k]);
    if (a !== undefined && b !== undefined && a !== b) out.push({ level: 'warning', message: `${k} do dimension_type (${a}) ≠ noise_settings (${b}).` });
  }
  return out;
}
