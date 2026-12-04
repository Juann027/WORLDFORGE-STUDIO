// Creation Kit 2.0 (seção de composição): índice compacto de módulos, esquemas só das categorias da tarefa,
// esquemas do documento/patch, exemplos pequenos e guia de correção. Kits por tarefa (ex.: só cavernas).
import { MODULE_CATEGORIES, type ModuleCategory } from './contract';
import { COMPOSITION_OPS_SCHEMA } from './ops';
import { moduleSchema, type ModuleRegistry } from './registry';

export const KIT_TASKS: Record<string, ModuleCategory[]> = {
  full: [...MODULE_CATEGORIES],
  terrain: ['terrain', 'surface'],
  caves: ['underground', 'surface'],
  biomes: ['environment', 'vegetation', 'surface'],
  vegetation: ['vegetation', 'environment'],
  structures: ['structures'],
  population: ['population'],
};

export const COMPOSITION_SCHEMA = {
  envelope: '{format:"worldforge-composition",version:1,id?,dimension:"id"|"ns:id",create?:{preset,values?},shared?:{param:value},recipe?,params?,overrides?,replace?,disable?,modules:[instância] | <categoria>:[instância]}',
  instance: '{id?(a-z0-9_, estável),module:"ns:id"|recipe:"ns:id",enabled?,<param>:valor…} — só parâmetros que diferem do padrão',
  categories: MODULE_CATEGORIES,
  refs: '"@instância" = biomas criados por essa instância; "@instância/local" = um deles. Listas de biomas vazias = biomas da composição/dimensão.',
  shared: 'shared.<param> vale para todo módulo que declara o parâmetro (a instância vence).',
  recipe: '{format:"worldforge-recipe",version:1,id,title,params?:{nome:spec},modules:[instância com "$param"]} — receitas aninhadas ≤ 4 níveis, sem ciclos',
  module: '{format:"worldforge-module",version:1,id,moduleVersion,category,title,description,ai,params:{nome:{type,default,min?,max?}},provides?,requires?,conflicts?,exclusive?,emit:[{to,id?,when?,if?,value}]} ou {…,extends:"ns:id",params:{nome:{default}}}',
  emitTargets: 'component|cave|relief|layer|surface|params|aquifer|biome|vegetation|ore|spawn|structure|structure_set|resource; valores aceitam "$param", "$param.0", {"$expr":"a*2"}, {"$if":"p","then":…,"else":…}, "{{id:x}}", "{{rid:x}}"',
  ops: COMPOSITION_OPS_SCHEMA,
};

export const COMPOSITION_GUIDE = `## Modular composition (WorldForge 1.5) — preferred for new worldgen

Describe intent with modules and parameters; the deterministic compiler writes all density functions, surface rules, biomes, features, structures and spawns. Do not write native worldgen JSON for things a module covers.

1. Pick modules from kit.json composition.index (one line each). Parameter schemas for this task are in composition.schemas.
2. Return a worldforge-composition: {"format":"worldforge-composition","version":1,"dimension":"realm","create":{"preset":"worldforge:continents"},"terrain":[{"module":"worldforge:fractured_highlands","amplitude":65},{"module":"worldforge:floating_islands","altitude":[150,280],"density":0.35}],"underground":[{"module":"worldforge:mega_caverns","size":1.6}],"environment":[{"id":"alien","module":"worldforge:alien_forest","primary":true}],"structures":[{"module":"worldforge:rare_ruins","spacing":96}]}
3. Only set parameters that differ from defaults. Keep instance ids stable: later edits address them.
4. Small edits: a worldforge-patch with composition ops, e.g. {"format":"worldforge-patch","version":1,"ops":[{"op":"module.set","id":"islands","params":{"density":0.5}}]} — only that composition is recompiled; unrelated resources stay byte-identical.
5. Recipes ("recipe":"worldforge:fantasy_realm" + params/overrides/replace/disable) give a full dimension in one line.
6. Imported (native) dimensions: modules attach surgical native edits (final_density components, surface rules, biome_source entries, biome features/spawns). Modules that only exist for generated terrain (relief, cave generators, layers, aquifer, params) are rejected with a clear message: use a worldforge-patch for those.
7. Validation errors are "path: message" (e.g. modules/islands/density: fora de 0..1). Fix only that field and resend.
`;

/** Seção composition do kit.json: índice compacto (todas as categorias) + esquemas só das categorias da tarefa. */
export function compositionKit(reg: ModuleRegistry, o: { task?: string; categories?: string[]; modules?: string[] } = {}) {
  const cats = (o.categories?.length ? o.categories : KIT_TASKS[o.task ?? 'full']) as string[] | undefined;
  if (!cats) throw new Error(`tarefa desconhecida: ${o.task} (${Object.keys(KIT_TASKS).join('|')})`);
  const all = reg.modules();
  const selected = all.filter((m) => cats.includes(m.category) || o.modules?.includes(m.id));
  return {
    version: 2,
    task: o.task ?? (o.categories ? 'custom' : 'full'),
    schema: COMPOSITION_SCHEMA,
    index: selected.map((m) => `${m.id} [${m.category}] ${m.ai}`),
    schemas: Object.fromEntries(selected.map((m) => [m.id, moduleSchema(reg, m.id, { paramsOnly: true }).params])),
    capabilities: Object.fromEntries(selected.filter((m) => m.requires?.length || m.conflicts?.length || m.exclusive).map((m) => [m.id, { requires: m.requires, conflicts: m.conflicts, exclusive: m.exclusive }])),
    recipes: reg.recipes().filter((r) => !cats || r.modules.some((i) => !i.module || selected.some((m) => m.id === i.module))).map((r) => `${r.id} ${r.ai ?? r.title}${r.params ? ' params: ' + Object.keys(r.params).join(',') : ''}`),
    examples: kitExamples(selected.map((m) => m.id)),
  };
}

export function kitExamples(ids: string[]) {
  const has = (id: string) => ids.includes(id);
  const ex: Record<string, unknown> = {};
  if (has('worldforge:mega_caverns')) ex.caves = { format: 'worldforge-composition', version: 1, dimension: 'realm', underground: [{ id: 'caverns', module: 'worldforge:mega_caverns', size: 1.6 }, { module: 'worldforge:vertical_fissures' }] };
  if (has('worldforge:floating_islands')) ex.terrain = { format: 'worldforge-composition', version: 1, dimension: 'realm', create: { preset: 'worldforge:continents' }, terrain: [{ module: 'worldforge:rolling_terrain' }, { id: 'islands', module: 'worldforge:floating_islands', altitude: [160, 250] }] };
  if (has('worldforge:alien_forest')) ex.biomes = { format: 'worldforge-composition', version: 1, dimension: 'realm', environment: [{ id: 'alien', module: 'worldforge:alien_forest', primary: true }, { module: 'worldforge:desolate_wasteland' }], vegetation: [{ module: 'worldforge:crystal_formations', biomes: ['@alien'] }] };
  ex.incremental = { format: 'worldforge-patch', version: 1, ops: [{ op: 'module.set', id: 'islands', params: { density: 0.5 } }, { op: 'module.add', module: 'worldforge:hanging_vegetation', id: 'vines' }, { op: 'module.enable', id: 'vines', enabled: false }] };
  ex.recipe = { format: 'worldforge-composition', version: 1, dimension: 'realm', recipe: 'worldforge:fantasy_realm', params: { amplitude: 80 }, overrides: { sky_islands: { density: 0.5 } }, disable: ['fauna'] };
  return ex;
}
