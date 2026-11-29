import { isObject, stringifyResource } from '@worldforge/worldgen';
import { sha256 } from './sha256';
import { getPath } from './biomes';
import { IMPORTED_PRESET, type DimensionDef, type Project } from './schema';

/** Tipos de recurso de worldgen reconhecidos na importação (datapacks, JARs e pastas de código-fonte). */
export type WorldgenKind = 'dimension' | 'dimension_type' | 'biome' | 'noise_settings' | 'density_function' | 'noise' | 'configured_feature' | 'placed_feature' | 'structure' | 'structure_set' | 'configured_carver' | 'processor_list' | 'template_pool' | 'worldgen_other';

const RE = /^data\/([a-z0-9_.-]+)\/(dimension|dimension_type|worldgen\/([a-z0-9_]+))\/([a-z0-9_./-]+)\.json$/;
const KNOWN = new Set(['biome', 'noise_settings', 'density_function', 'noise', 'configured_feature', 'placed_feature', 'structure', 'structure_set', 'configured_carver', 'processor_list', 'template_pool']);

export function worldgenKindOf(path: string): { kind: WorldgenKind; id: string } | null {
  const m = RE.exec(path);
  if (!m) return null;
  const kind = (m[2] === 'dimension' || m[2] === 'dimension_type' ? m[2] : KNOWN.has(m[3]) ? m[3] : 'worldgen_other') as WorldgenKind;
  return { kind, id: `${m[1]}:${m[4]}` };
}

export interface EditableField { key: string[]; label: string; type: 'number' | 'int' | 'bool' | 'string' | 'block' }
/** Campos editáveis no inspector visual por tipo. O resto do JSON é preservado e mostrado só para leitura. */
export const EDITABLE_FIELDS: Partial<Record<WorldgenKind, EditableField[]>> = {
  dimension_type: [
    { key: ['min_y'], label: 'min_y', type: 'int' }, { key: ['height'], label: 'height', type: 'int' }, { key: ['logical_height'], label: 'logical_height', type: 'int' },
    { key: ['ambient_light'], label: 'Luz ambiente', type: 'number' }, { key: ['coordinate_scale'], label: 'Escala de coordenadas', type: 'number' },
    { key: ['has_skylight'], label: 'Luz do céu', type: 'bool' }, { key: ['has_ceiling'], label: 'Teto', type: 'bool' }, { key: ['ultrawarm'], label: 'Ultraquente', type: 'bool' },
    { key: ['natural'], label: 'Natural', type: 'bool' }, { key: ['bed_works'], label: 'Cama funciona', type: 'bool' }, { key: ['respawn_anchor_works'], label: 'Âncora funciona', type: 'bool' },
    { key: ['piglin_safe'], label: 'Piglin seguro', type: 'bool' }, { key: ['has_raids'], label: 'Raids', type: 'bool' }, { key: ['effects'], label: 'Efeitos (céu)', type: 'string' },
  ],
  noise_settings: [
    { key: ['sea_level'], label: 'Nível do mar', type: 'int' }, { key: ['noise', 'min_y'], label: 'noise.min_y', type: 'int' }, { key: ['noise', 'height'], label: 'noise.height', type: 'int' },
    { key: ['default_block', 'Name'], label: 'Bloco padrão', type: 'block' }, { key: ['default_fluid', 'Name'], label: 'Fluido padrão', type: 'block' },
    { key: ['aquifers_enabled'], label: 'Aquíferos', type: 'bool' }, { key: ['ore_veins_enabled'], label: 'Veios de minério', type: 'bool' }, { key: ['disable_mob_generation'], label: 'Sem mobs na geração', type: 'bool' },
  ],
  dimension: [{ key: ['type'], label: 'dimension_type', type: 'string' }, { key: ['generator', 'settings'], label: 'noise_settings', type: 'string' }],
};

export interface WorldgenEntry { path: string; kind: WorldgenKind; id: string; editable: string[]; unsupported: string[]; thirdParty: boolean }

/** Classifica os recursos de worldgen do projeto: o que o editor visual edita e o que só é preservado. */
export function analyzeWorldgen(p: Project): WorldgenEntry[] {
  const out: WorldgenEntry[] = [];
  for (const [path, json] of Object.entries(p.resources)) {
    const k = worldgenKindOf(path);
    if (!k) continue;
    const editable = (EDITABLE_FIELDS[k.kind] ?? []).filter((f) => getPath(json, f.key) !== undefined).map((f) => f.key.join('.'));
    const unsupported: string[] = [];
    if (k.kind === 'biome') editable.push('temperature', 'downfall', 'effects.*'), unsupported.push('features/spawners/carvers: preservados, sem editor visual');
    else if (k.kind === 'dimension') {
      const gen = getPath(json, ['generator', 'type']);
      if (gen !== 'minecraft:noise') unsupported.push(`gerador ${String(gen)}: preservado, sem preview`);
      const bs = getPath(json, ['generator', 'biome_source', 'type']);
      if (bs === 'minecraft:multi_noise' && Array.isArray(getPath(json, ['generator', 'biome_source', 'biomes']))) editable.push('generator.biome_source.biomes[].biome');
      else if (bs === 'minecraft:fixed') editable.push('generator.biome_source.biome');
      else if (bs) unsupported.push(`biome_source ${String(bs)}: preservado`);
    } else if (k.kind === 'noise_settings') unsupported.push('noise_router e surface_rule: preservados, sem editor visual');
    else if (!EDITABLE_FIELDS[k.kind]) unsupported.push(`${k.kind}: preservado verbatim, sem editor visual`);
    out.push({ path, ...k, editable, unsupported, thirdParty: !!p.resourceOrigins?.[path] });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export const resourceSha = (v: unknown) => sha256(stringifyResource(v));

/** Recurso de terceiros sem alteração desde a importação (não vai para exportações). */
export function isUnmodifiedThirdParty(p: Project, path: string): boolean {
  const o = p.resourceOrigins?.[path];
  return !!o && path in p.resources && resourceSha(p.resources[path]) === o.sha256;
}

/** Registra dimensões importadas (JSON de dimension) como DimensionDef "imported", sem converter para preset. */
export function registerImportedDimensions(p: Project): string[] {
  const added: string[] = [];
  for (const [path, json] of Object.entries(p.resources)) {
    const k = worldgenKindOf(path);
    if (!k || k.kind !== 'dimension' || !isObject(json) || p.dimensions.some((d) => d.id === k.id)) continue;
    const d: DimensionDef = { id: k.id, preset: { type: IMPORTED_PRESET, version: 1, seed: '0', source: path } };
    p.dimensions.push(d);
    added.push(k.id);
  }
  return added;
}

/** Recursos relacionados de uma dimensão importada (dimension_type e noise_settings, se estiverem no projeto). */
export function importedDimensionResources(p: Project, sourcePath: string): { dimension?: string; dimensionType?: string; noiseSettings?: string; external: string[] } {
  const json = p.resources[sourcePath];
  const external: string[] = [];
  const res = (ref: unknown, folder: string) => {
    if (typeof ref !== 'string') return undefined;
    const [ns, path] = ref.includes(':') ? ref.split(':') : ['minecraft', ref];
    const f = `data/${ns}/${folder}/${path}.json`;
    if (f in p.resources) return f;
    external.push(ref);
    return undefined;
  };
  return {
    dimension: json === undefined ? undefined : sourcePath,
    dimensionType: res(getPath(json, ['type']), 'dimension_type'),
    noiseSettings: res(getPath(json, ['generator', 'settings']), 'worldgen/noise_settings'),
    external,
  };
}
