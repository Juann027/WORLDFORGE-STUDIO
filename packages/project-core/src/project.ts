import { validateScenes } from './sceneValidation';
import { TERRAIN_PRESETS, TERRAIN_PRESET_VERSION, canonicalize, isObject, isTerrainPreset, isValidNamespace, isValidRL, parseRL, validateTerrain, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';
import { validateBiome, biomeIdOfPath } from './biomes';
import { validateOres } from './ores';
import { validateStructures } from './structures';
import { validateVegetationModule } from './vegetation';
import { validateSpawns } from './mobSpawns';
import { isImportedDimension, isTerrainDimension, validateDimensionProperties } from './dimensions';
import { defaultCalamidadeModule, calamidadeRequirements } from '@worldforge/calamidade';
import { PROJECT_FORMAT, PROJECT_FORMAT_VERSION, TARGET, type DimensionDef, type Issue, type Project } from './schema';

export interface NewProjectOptions { id: string; name: string; namespace: string; goal?: string; dimension?: string; params?: Partial<TerrainParams>; preset?: TerrainPresetType }

export function createDimension(id: string, params?: Partial<TerrainParams>, type: TerrainPresetType = 'worldforge:ocean_islands'): DimensionDef {
  return { id, preset: { type, version: TERRAIN_PRESET_VERSION, params: { ...structuredClone(TERRAIN_PRESETS[type].defaults), ...params } } };
}

export function createProject(o: NewProjectOptions): Project {
  if (!isValidNamespace(o.namespace)) throw new Error(`Namespace inválido: ${o.namespace}`);
  return {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    meta: { id: o.id, name: o.name, namespace: o.namespace, goal: o.goal ?? '', minecraft: TARGET.minecraft, loader: { name: TARGET.loader, version: TARGET.loaderRange }, revision: 0 },
    dependencies: [
      { id: 'minecraft', kind: 'minecraft', versionRange: `[${TARGET.minecraft}]`, required: true },
      { id: 'neoforge', kind: 'loader', versionRange: TARGET.loaderRange, required: true },
    ],
    dimensions: [createDimension(o.dimension ?? `${o.namespace}:islands`, o.params, o.preset)],
    resources: {},
    assets: [],
    modules: { calamidade: defaultCalamidadeModule() },
  };
}

/** Cópia profunda com novo id/nome; revisão zerada. Campos desconhecidos são mantidos. */
export function duplicateProject(p: Project, id: string, name: string): Project {
  const c = structuredClone(p);
  c.meta = { ...c.meta, id, name, revision: 0 };
  return c;
}

/** Serialização determinística: chaves ordenadas, exceto JSON Minecraft importado (ordem original). */
export function serializeProject(p: Project): string {
  return JSON.stringify(canonicalize(p, new Set(['resources'])), null, 2) + '\n';
}

/** Lê e migra. Campos desconhecidos permanecem no objeto. */
export function parseProject(text: string): Project {
  const raw = JSON.parse(text) as unknown;
  if (!isObject(raw) || raw.format !== PROJECT_FORMAT) throw new Error('Arquivo não é um projeto WorldForge.');
  const v = typeof raw.formatVersion === 'number' ? raw.formatVersion : 0;
  if (v > PROJECT_FORMAT_VERSION) throw new Error(`Projeto formato ${v} é mais novo que o suportado (${PROJECT_FORMAT_VERSION}).`);
  if (!isObject(raw.meta) || typeof raw.meta.namespace !== 'string' || typeof raw.meta.id !== 'string') throw new Error('Projeto sem meta.id/meta.namespace.');
  const p = raw as unknown as Project;
  p.meta.name ??= p.meta.id; p.meta.goal ??= ''; p.meta.revision ??= 0;
  p.dependencies ??= [];
  p.dimensions ??= [];
  if (!Array.isArray(p.dimensions) || p.dimensions.some((d) => !isObject(d) || typeof d.id !== 'string' || !isObject(d.preset) || typeof (d.preset as { type?: unknown }).type !== 'string')) throw new Error('Dimensões malformadas.');
  p.resources ??= {};
  p.assets ??= [];
  p.modules ??= { calamidade: defaultCalamidadeModule() };
  if (!isObject(p.modules) || !isObject(p.resources) || !Array.isArray(p.assets) || !Array.isArray(p.dependencies)) throw new Error('Coleções do projeto malformadas.');
  p.modules.calamidade ??= defaultCalamidadeModule();
  // Módulos 0.5/0.6.1 parciais: listas ausentes viram vazias (estruturas e minérios são opcionais).
  if (isObject(p.modules.ores)) (p.modules.ores as { ores?: unknown }).ores ??= [];
  if (isObject(p.modules.mob_spawns)) (p.modules.mob_spawns as { rules?: unknown }).rules ??= [];
  if (isObject(p.modules.vegetation)) (p.modules.vegetation as { items?: unknown }).items ??= [];
  if (isObject(p.modules.structures)) { const s = p.modules.structures as { structures?: unknown; sets?: unknown }; s.structures ??= []; s.sets ??= []; }
  // Presets de terreno recebem os campos novos com o padrão do preset; dimensões importadas/desconhecidas ficam intactas.
  for (const d of p.dimensions) if (isTerrainPreset(d.preset.type)) { const t = d.preset as { params: TerrainParams }; const defaults = structuredClone(TERRAIN_PRESETS[d.preset.type].defaults);
    const supplied = isObject(t.params) ? t.params : {};
    t.params = { ...defaults, ...supplied } as TerrainParams;
    for (const key of ['aquifer', 'climate'] as const) t.params[key] = { ...defaults[key], ...(isObject(t.params[key]) ? t.params[key] : {}) } as never;
    for (const axis of ['temperature', 'humidity', 'erosion', 'weirdness'] as const) t.params.climate[axis] = { ...defaults.climate[axis], ...(isObject(t.params.climate[axis]) ? t.params.climate[axis] : {}) };
    for (const key of ['layers', 'relief', 'caveGenerators', 'undergroundBiomes', 'extraBiomes', 'components', 'surfaceRules'] as const) if (!Array.isArray(t.params[key])) t.params[key] = [];
    if (!isObject(t.params.dimensionType)) t.params.dimensionType = {}; }
  p.formatVersion = PROJECT_FORMAT_VERSION;
  return p;
}

export function validateProject(p: Project): Issue[] {
  const out: Issue[] = [];
  const err = (path: string, message: string) => out.push({ level: 'error', path, message });
  if (!isValidNamespace(p.meta.namespace)) err('meta.namespace', 'Namespace inválido (use a-z 0-9 _ . -).');
  if (!/^[a-z0-9_-]+$/.test(p.meta.id)) err('meta.id', 'ID do projeto: a-z 0-9 _ -.');
  const seen = new Set<string>();
  p.dimensions.forEach((d, i) => {
    const base = `dimensions[${i}]`;
    if (!isValidRL(d.id)) { err(`${base}.id`, `ID inválido: ${d.id}`); return; }
    if (seen.has(d.id)) err(`${base}.id`, `Dimensão duplicada: ${d.id}`);
    seen.add(d.id);
    if (parseRL(d.id).namespace === 'minecraft') err(`${base}.id`, 'Não sobrescreva dimensões vanilla nesta versão.');
    else if (parseRL(d.id).namespace !== p.meta.namespace) out.push({ level: 'warning', path: `${base}.id`, message: 'Namespace difere do projeto.' });
    if (isTerrainDimension(d)) for (const is of validateTerrain(d.preset.type, d.preset.params)) err(`${base}.preset.params.${is.field}`, is.message);
    else if (isImportedDimension(d)) { if (!(d.preset.source in p.resources)) err(`${base}.preset.source`, `JSON da dimensão ausente: ${d.preset.source}`); }
    else err(`${base}.preset.type`, `Preset não suportado: ${(d.preset as { type: string }).type}`);
    if (isTerrainDimension(d) || isImportedDimension(d)) for (const is of validateDimensionProperties(p, d)) out.push({ level: is.level, path: `${base}.dimensionType`, message: is.message });
  });
  for (const path of Object.keys(p.resources)) if (!/^(data|assets)\/[a-z0-9_.-]+\/[a-z0-9_./-]+\.json$/.test(path)) err(`resources["${path}"]`, 'Caminho de recurso inválido.');
  for (const [path, json] of Object.entries(p.resources)) if (biomeIdOfPath(path)) out.push(...validateBiome(path, json));
  out.push(...validateOres(p));
  out.push(...validateStructures(p));
  out.push(...validateVegetationModule(p));
  out.push(...validateSpawns(p));
  for (const [id,ref] of Object.entries(p.contentRefs ?? {})) if (ref?.ownership === 'unknown') out.push({level:'warning',path:'contentRefs.'+id,message:'Namespace sem proprietário verificado; confira a dependência manualmente.'});
  out.push(...validateScenes(p));
  const cal = calamidadeRequirements(p.modules.calamidade);
  if (cal.dependency && !p.dependencies.some((d) => d.id === cal.dependency!.id)) out.push({ level: 'warning', path: 'dependencies', message: 'Calamidade habilitado sem dependência declarada (será adicionada na exportação).' });
  return out;
}
