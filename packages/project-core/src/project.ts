import { OCEAN_ISLANDS_DEFAULTS, OCEAN_ISLANDS_PRESET_VERSION, canonicalize, isObject, isValidNamespace, isValidRL, parseRL, validateOceanIslands, type OceanIslandsParams } from '@worldforge/worldgen';
import { defaultCalamidadeModule, calamidadeRequirements } from '@worldforge/calamidade';
import { PROJECT_FORMAT, PROJECT_FORMAT_VERSION, TARGET, type DimensionDef, type Issue, type Project } from './schema';

export interface NewProjectOptions { id: string; name: string; namespace: string; goal?: string; dimension?: string; params?: Partial<OceanIslandsParams> }

export function createDimension(id: string, params?: Partial<OceanIslandsParams>): DimensionDef {
  return { id, preset: { type: 'worldforge:ocean_islands', version: OCEAN_ISLANDS_PRESET_VERSION, params: { ...OCEAN_ISLANDS_DEFAULTS, ...params } } };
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
    dimensions: [createDimension(o.dimension ?? `${o.namespace}:islands`, o.params)],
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
  const p = raw as unknown as Project;
  p.dependencies ??= [];
  p.dimensions ??= [];
  p.resources ??= {};
  p.assets ??= [];
  p.modules ??= { calamidade: defaultCalamidadeModule() };
  p.modules.calamidade ??= defaultCalamidadeModule();
  for (const d of p.dimensions) d.preset.params = { ...OCEAN_ISLANDS_DEFAULTS, ...d.preset.params };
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
    if (d.preset.type !== 'worldforge:ocean_islands') err(`${base}.preset.type`, `Preset não suportado: ${d.preset.type}`);
    else for (const is of validateOceanIslands(d.preset.params)) err(`${base}.preset.params.${is.field}`, is.message);
  });
  for (const path of Object.keys(p.resources)) if (!/^(data|assets)\/[a-z0-9_.-]+\/[a-z0-9_./-]+\.json$/.test(path)) err(`resources["${path}"]`, 'Caminho de recurso inválido.');
  const cal = calamidadeRequirements(p.modules.calamidade);
  if (cal.dependency && !p.dependencies.some((d) => d.id === cal.dependency!.id)) out.push({ level: 'warning', path: 'dependencies', message: 'Calamidade habilitado sem dependência declarada (será adicionada na exportação).' });
  return out;
}
