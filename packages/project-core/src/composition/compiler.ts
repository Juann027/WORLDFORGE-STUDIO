// 1.5 Compilador de composição: documento compacto (módulos + parâmetros) → campos/recursos nativos do projeto.
// Determinístico (sem relógio/aleatoriedade), idempotente e incremental: cada composição registra o que emitiu
// (`owned`); recompilar desfaz só isso (com detecção de edição manual posterior) e reaplica. Recursos não
// relacionados ficam byte a byte. Dimensões importadas recebem edições nativas cirúrgicas (final_density,
// surface_rule, biome_source) e nunca são reconstruídas.
import {
  AQUIFER_DEFAULTS, CAVE_SHAPE_DEFAULTS, COMBINE_OPS, COMPONENT_DEFAULTS, ORE_DEFAULTS, RELIEF_DEFAULTS, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS,
  SURFACE_TEMPLATES, TERRAIN_COMPONENT_KINDS, buildSurfaceRule, compileComponent, getAt, insertComponent, insertSurfaceRule, newVegetation, parseRL, setAt,
  VEG_KINDS, defaultSalt, isTerrainPreset, type CombineOp, type SurfaceTemplate, type SurfaceTemplateParams, type TerrainParams, type VegKind,
} from '@worldforge/worldgen';
import { biomePath, biomeTemplate, projectBiomes } from '../biomes';
import { createDimension, parseProject } from '../project';
import { mergeValues } from '../worldgenCreation';
import { importedDimensionResources, resourceSha } from '../worldgenImport';
import { SPAWN_DEFAULTS } from '../mobSpawns';
import type { Project, TerrainPreset } from '../schema';
import {
  COMPOSITION_FORMAT, GENERATED_ONLY, INSTANCE_RE, MODULE_CATEGORIES, checkParam, evalExpr, resolveTemplate, truthy,
  type CompositionDoc, type EmitSpec, type InstanceDoc, type ModuleDef, type RecipeDef,
} from './contract';
import { ModuleRegistry, type LibrarySource } from './registry';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

export interface Diagnostic { level: 'error' | 'warning' | 'info'; path: string; message: string }
export const ITEM_KINDS = ['vegetation', 'ore', 'spawn', 'structure', 'structure_set'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
const ITEM_LIST: Record<ItemKind, [string, string]> = { vegetation: ['vegetation', 'items'], ore: ['ores', 'ores'], spawn: ['mob_spawns', 'rules'], structure: ['structures', 'structures'], structure_set: ['structures', 'sets'] };

/** O que uma composição emitiu (para recompilar/remover sem tocar no resto). */
export interface Owned {
  components: string[]; caveGenerators: string[]; relief: string[]; layers: string[]; surfaceRules: string[];
  extraBiomes: string[]; undergroundBiomes: string[];
  params: Record<string, { before: unknown; after: unknown }>;
  aquifer?: { before: unknown; after: unknown };
  items: Record<ItemKind, string[]>;
  /** before = JSON anterior (null = não existia); after = sha256 após a compilação. */
  resources: Record<string, { before: unknown; after: string }>;
  createdDimension?: boolean;
  /** ID emitido → instância (rastreabilidade no editor/preview). */
  byId?: Record<string, string>;
  /** Instância → módulo efetivo. */
  modules?: Record<string, string>;
}
/** Estado salvo no projeto (`modules.composition.compositions[]`): o documento normalizado + posse. */
export interface CompositionState {
  id: string; dimension: string;
  create?: CompositionDoc['create']; shared?: Json; recipe?: string; params?: Json;
  overrides?: CompositionDoc['overrides']; replace?: CompositionDoc['replace']; disable?: string[];
  modules: InstanceDoc[];
  owned?: Owned;
  /** sha256 do estado de entrada compilado (diagnóstico de "desatualizado"). */
  inputSha256?: string;
}
export interface CompositionStore { version: 1; compositions: CompositionState[]; library: ModuleDef[]; recipes: RecipeDef[] }

export const emptyOwned = (): Owned => ({ components: [], caveGenerators: [], relief: [], layers: [], surfaceRules: [], extraBiomes: [], undergroundBiomes: [], params: {}, items: { vegetation: [], ore: [], spawn: [], structure: [], structure_set: [] }, resources: {} });

export function compositionStore(p: Project): CompositionStore {
  const s = p.modules.composition as Partial<CompositionStore> | undefined;
  return { version: 1, compositions: s?.compositions ?? [], library: s?.library ?? [], recipes: s?.recipes ?? [] };
}
const withStore = (p: Project, s: CompositionStore): Project => ({ ...p, modules: { ...p.modules, composition: s } });

/** Registro com a biblioteca do projeto (+ fontes extras: workspace, importados). */
export function registryFor(p: Project, extra: LibrarySource[] = []): ModuleRegistry {
  const s = compositionStore(p);
  return new ModuleRegistry([...extra, { origin: 'project', modules: s.library, recipes: s.recipes }]);
}

// ---------------------------------------------------------------- normalização do documento

const DOC_KEYS = ['format', 'version', 'id', 'dimension', 'create', 'shared', 'recipe', 'params', 'overrides', 'replace', 'disable', 'modules', 'library', 'recipes', 'description'];
const INSTANCE_KEYS = ['id', 'module', 'recipe', 'enabled', 'params', 'overrides', 'replace', 'disable'];

/** Documento (formas: `modules:[…]` e/ou listas por categoria) → estado. IDs de instância derivados e estáveis. */
export function normalizeComposition(doc: unknown, ns: string): CompositionState {
  if (!isObj(doc) || doc.format !== COMPOSITION_FORMAT || doc.version !== 1) throw new Error(`esperado {format:"${COMPOSITION_FORMAT}",version:1,dimension,modules}`);
  if (JSON.stringify(doc).length > 512 * 1024) throw new Error('composição acima de 512 KiB');
  for (const k of Object.keys(doc)) if (!DOC_KEYS.includes(k) && !(MODULE_CATEGORIES as readonly string[]).includes(k)) throw new Error(`${k}: campo não suportado (categorias: ${MODULE_CATEGORIES.join('|')})`);
  if (typeof doc.dimension !== 'string' || !doc.dimension) throw new Error('dimension: obrigatório');
  const dimension = doc.dimension.includes(':') ? doc.dimension : `${ns}:${doc.dimension}`;
  const raw: unknown[] = [...((doc.modules as unknown[]) ?? []), ...MODULE_CATEGORIES.flatMap((c) => (doc[c] as unknown[]) ?? [])];
  if (raw.length > 64) throw new Error('máximo de 64 instâncias');
  const taken = new Set<string>();
  const modules = raw.map((x, i) => normalizeInstance(x, `modules/${i}`, taken));
  const id = typeof doc.id === 'string' ? doc.id : dimension.split(':')[1].replace(/[^a-z0-9_]/g, '_').slice(0, 32);
  if (!INSTANCE_RE.test(id)) throw new Error('id: a-z0-9_ (começa com letra, ≤ 32)');
  const s: CompositionState = { id, dimension, modules };
  for (const k of ['create', 'shared', 'recipe', 'params', 'overrides', 'replace', 'disable'] as const) if (doc[k] !== undefined) (s as unknown as Json)[k] = structuredClone(doc[k]);
  return s;
}

export function normalizeInstance(x: unknown, path: string, taken: Set<string>): InstanceDoc {
  if (!isObj(x)) throw new Error(`${path}: objeto`);
  const src = (x.module ?? x.recipe) as string;
  if ((x.module === undefined) === (x.recipe === undefined) || typeof src !== 'string') throw new Error(`${path}: module OU recipe`);
  const params: Json = { ...((x.params as Json) ?? {}) };
  for (const [k, v] of Object.entries(x)) if (!INSTANCE_KEYS.includes(k)) params[k] = v; // parâmetros inline (forma compacta)
  let id = typeof x.id === 'string' ? x.id : (src.split(':').pop() ?? 'm').replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '').slice(0, 28) || 'm';
  if (x.id === undefined) { const base = id; let n = 2; while (taken.has(id)) id = `${base}_${n++}`; }
  if (!INSTANCE_RE.test(id)) throw new Error(`${path}/id: a-z0-9_ (começa com letra, ≤ 32)`);
  if (taken.has(id)) throw new Error(`${path}/id: duplicado ${id}`);
  taken.add(id);
  const out: InstanceDoc = { id, [x.module !== undefined ? 'module' : 'recipe']: src };
  if (x.enabled === false) out.enabled = false;
  if (Object.keys(params).length) out.params = params;
  for (const k of ['overrides', 'replace', 'disable'] as const) if (x[k] !== undefined) out[k] = structuredClone(x[k]) as never;
  return out;
}

/** Estado → documento portátil compacto (round-trip com normalizeComposition). */
export function compositionDoc(s: CompositionState, library: ModuleDef[] = [], recipes: RecipeDef[] = []): CompositionDoc {
  const doc: CompositionDoc = { format: COMPOSITION_FORMAT, version: 1, id: s.id, dimension: s.dimension };
  for (const k of ['create', 'shared', 'recipe', 'params', 'overrides', 'replace', 'disable'] as const) if (s[k] !== undefined) (doc as Json)[k] = structuredClone(s[k]);
  doc.modules = s.modules.map((m) => structuredClone(m));
  if (library.length) doc.library = library;
  if (recipes.length) doc.recipes = recipes;
  return doc;
}

// ---------------------------------------------------------------- expansão (receitas aninhadas)

export interface Resolved { id: string; module: ModuleDef; params: Json; enabled: boolean; from: string }

export function expandComposition(s: CompositionState, reg: ModuleRegistry, diags: Diagnostic[]): Resolved[] {
  const out: Resolved[] = [];
  const top: InstanceDoc[] = s.recipe ? [{ id: '', recipe: s.recipe, params: s.params, overrides: s.overrides, replace: s.replace, disable: s.disable }] : [];
  for (const inst of [...top, ...s.modules]) out.push(...expandInstance(inst, '', reg, diags, [], 0));
  const seen = new Set<string>();
  for (const r of out) { if (seen.has(r.id)) diags.push({ level: 'error', path: r.from, message: `ID de instância repetido após expansão: ${r.id}` }); seen.add(r.id); }
  return out;
}

function expandInstance(inst: InstanceDoc, prefix: string, reg: ModuleRegistry, diags: Diagnostic[], stack: string[], depth: number): Resolved[] {
  const full = [prefix, inst.id].filter(Boolean).join('_');
  const path = `modules/${full || '(receita)'}`;
  if (full.length > 40) { diags.push({ level: 'error', path, message: 'ID expandido > 40 caracteres: encurte os IDs de instância' }); return []; }
  if (inst.module) {
    let m: ModuleDef;
    try { m = reg.module(inst.module); } catch (e) { diags.push({ level: 'error', path, message: (e as Error).message }); return []; }
    return [{ id: full, module: m, params: { ...((inst.params as Json) ?? {}) }, enabled: inst.enabled !== false, from: path }];
  }
  const rid = inst.recipe!;
  if (stack.includes(rid)) { diags.push({ level: 'error', path, message: `receita cíclica: ${[...stack, rid].join(' → ')}` }); return []; }
  if (depth >= 4) { diags.push({ level: 'error', path, message: 'receitas aninhadas além de 4 níveis' }); return []; }
  let r: RecipeDef;
  try { r = reg.recipe(rid); } catch (e) { diags.push({ level: 'error', path, message: (e as Error).message }); return []; }
  // parâmetros expostos da receita: padrões + valores da instância
  const rp: Json = {};
  for (const [k, spec] of Object.entries(r.params ?? {})) {
    const v = inst.params && k in inst.params ? inst.params[k] : spec.default;
    const err = checkParam(spec, v);
    if (err) diags.push({ level: 'error', path: `${path}/${k}`, message: err });
    rp[k] = v;
  }
  for (const k of Object.keys(inst.params ?? {})) if (!r.params?.[k]) diags.push({ level: 'error', path: `${path}/${k}`, message: `parâmetro desconhecido da receita ${rid} (${Object.keys(r.params ?? {}).join(', ') || 'nenhum'})` });
  // "$param" → parâmetro da receita; "@inst" (referência a biomas de outra instância) ganha o prefixo desta receita
  const sub = (v: unknown): unknown => (typeof v === 'string' && /^\$[A-Za-z_]\w*$/.test(v) && v.slice(1) in rp ? structuredClone(rp[v.slice(1)])
    : typeof v === 'string' && /^@[a-z]/.test(v) && full ? `@${full}_${v.slice(1)}` : Array.isArray(v) ? v.map(sub) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v);
  const children: Resolved[] = [];
  for (const child of r.modules) {
    const c = structuredClone(child) as InstanceDoc;
    if (c.params) c.params = sub(c.params) as Json;
    children.push(...expandInstance(c, full, reg, diags, [...stack, rid], depth + 1));
  }
  const key = (k: string) => [full, k].filter(Boolean).join('_');
  const byId = new Map(children.map((c) => [c.id, c]));
  const missing = (k: string, what: string) => diags.push({ level: 'error', path: `${path}/${what}/${k}`, message: `instância inexistente na receita ${rid}: ${k} (${children.map((c) => c.id.slice(full ? full.length + 1 : 0)).join(', ')})` });
  for (const [k, ov] of Object.entries(inst.overrides ?? {})) { const c = byId.get(key(k)); if (!c) missing(k, 'overrides'); else c.params = { ...c.params, ...ov }; }
  for (const [k, rep] of Object.entries(inst.replace ?? {})) {
    const c = byId.get(key(k));
    if (!c) { missing(k, 'replace'); continue; }
    try { c.module = reg.module(rep.module); c.params = { ...(rep.params ?? {}) }; } catch (e) { diags.push({ level: 'error', path: `${path}/replace/${k}`, message: (e as Error).message }); }
  }
  for (const k of inst.disable ?? []) { const c = byId.get(key(k)); if (!c) missing(k, 'disable'); else c.enabled = false; }
  if (inst.enabled === false) for (const c of children) c.enabled = false;
  return children;
}

// ---------------------------------------------------------------- parâmetros

function resolveParams(r: Resolved, shared: Json, diags: Diagnostic[]): Json {
  const out: Json = {};
  for (const [k, spec] of Object.entries(r.module.params)) {
    const v = k in r.params ? r.params[k] : k in shared ? shared[k] : structuredClone(spec.default);
    const refOk = typeof v === 'string' && v.startsWith('@') || (Array.isArray(v) && v.some((x) => typeof x === 'string' && x.startsWith('@')));
    const err = refOk && (spec.type === 'biome' || spec.type === 'list') ? null : checkParam(spec, v);
    if (err) diags.push({ level: 'error', path: `${r.from}/${k}`, message: err });
    out[k] = v;
  }
  for (const k of Object.keys(r.params)) if (!r.module.params[k]) diags.push({ level: 'error', path: `${r.from}/${k}`, message: `parâmetro desconhecido de ${r.module.id} (${Object.keys(r.module.params).join(', ')})` });
  return out;
}

// ---------------------------------------------------------------- compilação

export interface CompileResult {
  ok: boolean; project: Project; state: CompositionState; diagnostics: Diagnostic[];
  instances: { id: string; module: string; enabled: boolean; emitted: number }[];
  /** Resumo do que foi gerado (sem JSON). */
  emitted: { kind: string; id: string; instance: string }[];
  touched: string[];
}
export interface CompileOptions { extra?: LibrarySource[]; /** Ignora edições manuais posteriores ao desfazer (revisão humana). */ force?: boolean }

/** Desfaz a emissão anterior de uma composição. Conflitos (recurso editado depois) viram erros. */
export function uncompile(p: Project, s: CompositionState, diags: Diagnostic[], force = false): Project {
  const o = s.owned;
  if (!o) return p;
  let out = structuredClone(p);
  for (const [path, r] of Object.entries(o.resources)) {
    const cur = out.resources[path];
    if (cur !== undefined && resourceSha(cur) !== r.after && !force) { diags.push({ level: 'error', path, message: 'editado manualmente após a composição: reverta, use force (revisão) ou edite pelo editor avançado' }); continue; }
    if (r.before === null || r.before === undefined) delete out.resources[path]; else out.resources[path] = structuredClone(r.before);
  }
  const d = out.dimensions.find((x) => x.id === s.dimension);
  if (d && isTerrainPreset(d.preset.type)) {
    const pr = (d.preset as TerrainPreset).params as unknown as Json;
    const drop = (k: string, ids: string[], key = 'id') => { if (Array.isArray(pr[k])) pr[k] = (pr[k] as Json[]).filter((x) => !ids.includes(String(x[key]))); };
    drop('components', o.components); drop('caveGenerators', o.caveGenerators); drop('relief', o.relief); drop('layers', o.layers);
    drop('extraBiomes', o.extraBiomes, 'biome'); drop('undergroundBiomes', o.undergroundBiomes, 'biome');
    if (Array.isArray(pr.surfaceRules)) pr.surfaceRules = (pr.surfaceRules as unknown[]).filter((r) => !o.surfaceRules.includes(JSON.stringify(r)));
    for (const [k, v] of Object.entries(o.params)) if (JSON.stringify(pr[k]) === JSON.stringify(v.after)) pr[k] = structuredClone(v.before);
    if (o.aquifer && JSON.stringify(pr.aquifer) === JSON.stringify(o.aquifer.after)) pr.aquifer = structuredClone(o.aquifer.before);
  }
  for (const k of ITEM_KINDS) {
    const [mod, list] = ITEM_LIST[k];
    const m = out.modules[mod] as Json | undefined;
    if (m && Array.isArray(m[list])) m[list] = (m[list] as Json[]).filter((x) => !o.items[k].includes(String(x.id)));
  }
  return out;
}

const CATEGORY_ORDER = (c: string) => (MODULE_CATEGORIES as readonly string[]).indexOf(c);

/**
 * Compila (ou recompila) uma composição no projeto. Nunca lança por erro semântico: devolve ok=false + diagnósticos
 * concisos e o projeto original. O estado é gravado em modules.composition com a posse da emissão.
 */
export function compileComposition(project: Project, state: CompositionState, o: CompileOptions = {}): CompileResult {
  const diags: Diagnostic[] = [];
  const reg = registryFor(project, o.extra);
  for (const w of reg.warnings) diags.push({ level: 'warning', path: 'library', message: w });
  const ns = project.meta.namespace;
  const fail = (): CompileResult => ({ ok: false, project, state, diagnostics: diags, instances: [], emitted: [], touched: [] });
  const store = compositionStore(project);
  const prev = store.compositions.find((c) => c.id === state.id);
  const other = store.compositions.find((c) => c.id !== state.id && c.dimension === state.dimension);
  if (other) diags.push({ level: 'warning', path: 'dimension', message: `a composição ${other.id} também atua em ${state.dimension}; IDs de instância devem ser distintos` });

  let p = prev ? uncompile(project, prev, diags, o.force) : structuredClone(project);
  if (diags.some((d) => d.level === 'error')) return fail();
  const owned = emptyOwned();
  if (prev?.owned?.createdDimension) owned.createdDimension = true;

  // dimensão alvo (criada se pedido)
  let dim = p.dimensions.find((x) => x.id === state.dimension);
  const create = state.create ?? (state.recipe && reg.hasRecipe(state.recipe) ? reg.recipe(state.recipe).create : undefined);
  if (!dim) {
    if (!create) { diags.push({ level: 'error', path: 'dimension', message: `dimensão inexistente: ${state.dimension} (use create:{preset})` }); return fail(); }
    if (parseRL(state.dimension).namespace !== ns) { diags.push({ level: 'error', path: 'dimension', message: `use o namespace do projeto (${ns})` }); return fail(); }
    const preset = (create.preset ?? 'worldforge:continents') as never;
    if (!isTerrainPreset(preset)) { diags.push({ level: 'error', path: 'create/preset', message: 'preset desconhecido' }); return fail(); }
    dim = createDimension(state.dimension, undefined, preset);
    if (create.values) (dim.preset as TerrainPreset).params = mergeValues((dim.preset as TerrainPreset).params as unknown as Json, create.values) as unknown as TerrainParams;
    p.dimensions.push(dim);
    owned.createdDimension = true;
  }
  const imported = dim.preset.type === 'worldforge:imported';
  const kind = imported ? 'imported' : 'generated';
  const params = imported ? undefined : ((dim.preset as TerrainPreset).params as unknown as Json);
  const dimPath = parseRL(dim.id).path;
  const nsRes = imported ? importedDimensionResources(p, (dim.preset as { source: string }).source) : undefined;

  // expansão + validação de parâmetros
  const resolved = expandComposition(state, reg, diags);
  const shared = (state.shared ?? {}) as Json;
  const active = resolved.filter((r) => r.enabled);
  const scopes = new Map<string, Json>();
  for (const r of resolved) scopes.set(r.id, resolveParams(r, shared, diags));
  for (const k of Object.keys(shared)) if (!active.some((r) => k in r.module.params)) diags.push({ level: 'warning', path: `shared/${k}`, message: 'nenhum módulo ativo usa este parâmetro' });

  // dependências, conflitos e slots exclusivos
  const caps = new Map<string, string[]>();
  for (const r of active) for (const c of r.module.provides ?? []) caps.set(c, [...(caps.get(c) ?? []), r.id]);
  const hasCap = (c: string) => [...caps.keys()].some((k) => k === c || k.startsWith(c + '.'));
  const slots = new Map<string, string>();
  for (const r of active) {
    for (const c of r.module.requires ?? []) if (!hasCap(c)) diags.push({ level: 'error', path: r.from, message: `${r.module.id} exige a capacidade "${c}" (adicione um módulo que a ofereça)` });
    for (const c of r.module.recommends ?? []) if (!hasCap(c)) diags.push({ level: 'info', path: r.from, message: `recomenda "${c}"` });
    for (const c of r.module.conflicts ?? []) for (const other of caps.get(c) ?? []) if (other !== r.id) diags.push({ level: 'error', path: r.from, message: `incompatível com ${other} (${c})` });
    if (r.module.exclusive) { const prevSlot = slots.get(r.module.exclusive); if (prevSlot) diags.push({ level: 'error', path: r.from, message: `slot exclusivo "${r.module.exclusive}" já ocupado por ${prevSlot}` }); else slots.set(r.module.exclusive, r.id); }
    const supported = r.module.emit.filter((e) => emitApplies(e, kind));
    if (!supported.length) diags.push({ level: 'error', path: r.from, message: `${r.module.id} não se aplica a dimensão ${kind === 'imported' ? 'importada: use Worldgen › Composição (editor avançado) ou um worldforge-patch nativo' : 'gerada'}` });
    else if (supported.length < r.module.emit.length && kind === 'imported') diags.push({ level: 'warning', path: r.from, message: `partes não aplicáveis a dimensão importada foram ignoradas (${[...new Set(r.module.emit.filter((e) => !emitApplies(e, kind)).map((e) => e.to))].join(', ')})` });
  }
  if (diags.some((d) => d.level === 'error')) return fail();

  // ----- emissão
  const emitted: CompileResult['emitted'] = [];
  const counts = new Map<string, number>();
  const createdBiomes: string[] = [];
  const biomesByInst = new Map<string, string[]>();
  const paramSetBy = new Map<string, { inst: string; value: string }>();
  const err = (path: string, message: string) => diags.push({ level: 'error', path, message });
  const snapshot = (path: string) => { if (!(path in owned.resources)) owned.resources[path] = { before: p.resources[path] === undefined ? null : structuredClone(p.resources[path]), after: '' }; };
  const writeRes = (path: string, json: unknown) => { snapshot(path); p.resources[path] = json; };
  const existingBiomes = new Set(projectBiomes(p).map((b) => b.id));

  owned.modules = Object.fromEntries(active.map((r) => [r.id, r.module.id]));
  const ordered = [...active].sort((a, b) => CATEGORY_ORDER(a.module.category) - CATEGORY_ORDER(b.module.category));
  // fase 1: biomas (para que vegetação/spawns/estruturas saibam os biomas-alvo); fase 2: o resto
  for (const phase of [1, 2] as const) {
    for (const r of ordered) {
      const scope0 = scopes.get(r.id)!;
      const scope: Json = phase === 1 ? scope0 : expandRefs(scope0, biomesByInst, r.from, diags);
      scope.targetBiomes = targetBiomes();
      [scope.dimMinY, scope.dimMaxY] = bounds();
      scope.seaLevel = params ? params.seaLevel : Number((nsRes?.noiseSettings ? getAt(p.resources[nsRes.noiseSettings], ['sea_level']) : 63) ?? 63);
      const ctx = { ns, inst: r.id, dim: dimPath };
      let local = 0;
      for (const [ei, e] of r.module.emit.entries()) {
        if ((e.to === 'biome') !== (phase === 1) || !emitApplies(e, kind)) continue;
        const at = `${r.from}/emit/${ei}`;
        try {
          if (e.if !== undefined && !truthy(evalExpr(e.if, scope))) continue;
          const v = resolveTemplate(e.value ?? {}, scope, ctx) as Json;
          const lid = e.id ?? `${e.to}${++local}`;
          const id = `${r.id}_${lid}`;
          emitOne(r, e, v, id, at, scope);
          counts.set(r.id, (counts.get(r.id) ?? 0) + 1);
        } catch (x) { err(at, (x as Error).message); }
      }
    }
  }

  function targetBiomes(): string[] {
    if (createdBiomes.length) return [...createdBiomes];
    const all = new Set(projectBiomes(p).map((b) => b.id));
    if (params) return [...new Set([String(params.islandBiome), String(params.oceanBiome), ...((params.extraBiomes as Json[]) ?? []).map((b) => String(b.biome))])].filter((b) => all.has(b));
    return nativeBiomes().filter((b) => all.has(b));
  }
  function nativeBiomes(): string[] {
    const src = nsRes?.dimension ? getAt(p.resources[nsRes.dimension], ['generator', 'biome_source']) as Json : undefined;
    if (!src) return [];
    if (typeof src.biome === 'string') return [src.biome];
    if (Array.isArray(src.biomes)) return (src.biomes as unknown[]).map((b) => (typeof b === 'string' ? b : String((b as Json).biome)));
    return [];
  }

  function emitOne(r: Resolved, e: EmitSpec, v: Json, id: string, at: string, scope: Json) {
    const record = (k: string, x = id) => { emitted.push({ kind: k, id: x, instance: r.id }); (owned.byId ??= {})[x] = r.id; };
    if (!/^[a-z0-9_]{1,48}$/.test(id)) throw new Error(`ID gerado inválido ou longo: ${id}`);
    switch (e.to) {
      case 'component': {
        const k = String(v.kind ?? 'ground');
        if (!(TERRAIN_COMPONENT_KINDS as readonly string[]).includes(k) || k === 'native') throw new Error(`component.kind: ${TERRAIN_COMPONENT_KINDS.filter((x) => x !== 'native').join('|')}`);
        const comp = { ...structuredClone(COMPONENT_DEFAULTS[k as keyof typeof COMPONENT_DEFAULTS]), ...v, id, kind: k, enabled: true } as Json;
        checkVertical(comp.yMin as number, comp.yMax as number, at);
        if (params) {
          const list = params.components as Json[];
          if (list.some((c) => c.id === id)) throw new Error(`componente ${id} já existe e não é desta composição (IDs de instância são globais no projeto: renomeie a instância ou use {id,recipe} como prefixo)`);
          list.push(comp); owned.components.push(id);
        } else {
          const path = nsRes?.noiseSettings;
          if (!path) throw new Error('noise_settings da dimensão importada não está no projeto');
          const fd = getAt(p.resources[path], ['noise_router', 'final_density']);
          const base = path.replace(/^data\/[^/]+\/worldgen\/noise_settings\//, '').replace(/\.json$/, '').replace(/\//g, '_');
          const nsOf = path.split('/')[1];
          const compiled = compileComponent(comp as never, `${nsOf}:${base}_c_${id}`);
          const op = (e.combine ?? comp.combine) as CombineOp;
          if (!(COMBINE_OPS as readonly string[]).includes(op)) throw new Error(`combine: ${COMBINE_OPS.join('|')}`);
          writeRes(path, setAt(p.resources[path], ['noise_router', 'final_density'], insertComponent(fd, compiled.density, op, comp.weight as number | undefined)));
          for (const [nid, json] of Object.entries(compiled.noises)) { const rl = parseRL(nid); const np = `data/${rl.namespace}/worldgen/noise/${rl.path}.json`; if (np in p.resources && !(np in owned.resources)) throw new Error(`ruído ${nid} já existe`); writeRes(np, json); }
        }
        return record('component');
      }
      case 'cave': {
        const shape = String(v.shape ?? 'cheese') as keyof typeof CAVE_SHAPE_DEFAULTS;
        if (!CAVE_SHAPE_DEFAULTS[shape]) throw new Error(`cave.shape: ${Object.keys(CAVE_SHAPE_DEFAULTS).join('|')}`);
        const g = { ...structuredClone(CAVE_SHAPE_DEFAULTS[shape]), minY: params!.minY, maxY: (params!.minY as number) + 128, ...v, id, shape, enabled: true } as Json;
        checkVertical(g.minY as number, g.maxY as number, at);
        pushOwned('caveGenerators', g, owned.caveGenerators);
        return record('cave');
      }
      case 'relief': {
        const k = String(v.kind ?? 'hills') as keyof typeof RELIEF_DEFAULTS;
        if (!RELIEF_DEFAULTS[k]) throw new Error(`relief.kind: ${Object.keys(RELIEF_DEFAULTS).join('|')}`);
        pushOwned('relief', { ...structuredClone(RELIEF_DEFAULTS[k]), ...v, id, kind: k, enabled: true }, owned.relief);
        return record('relief');
      }
      case 'layer': {
        pushOwned('layers', { name: id, block: 'minecraft:stone', mode: 'surface', offset: 0, thickness: 1, fromY: 0, toY: 0, ...v, id, enabled: true }, owned.layers);
        return record('layer');
      }
      case 'surface': {
        const t = String(e.template ?? v.template) as SurfaceTemplate;
        if (!(SURFACE_TEMPLATES as readonly string[]).includes(t)) throw new Error(`template: ${SURFACE_TEMPLATES.join('|')}`);
        const sp = resolveTemplate(e.params ?? v.params ?? v, scope, { ns: p.meta.namespace, inst: r.id, dim: dimPath }) as unknown as SurfaceTemplateParams;
        const rule = buildSurfaceRule(t, sp);
        if (params) { (params.surfaceRules as unknown[]).push(rule); owned.surfaceRules.push(JSON.stringify(rule)); }
        else {
          const path = nsRes?.noiseSettings;
          if (!path) throw new Error('noise_settings da dimensão importada não está no projeto');
          const cur = getAt(p.resources[path], ['surface_rule']) as Json;
          const seq = isObj(cur) && Array.isArray(cur.sequence) ? cur.sequence as unknown[] : [];
          const after = seq.findIndex((x) => JSON.stringify(x).includes('bedrock')) + 1; // depois da bedrock
          writeRes(path, setAt(p.resources[path], ['surface_rule'], insertSurfaceRule(cur, [], after, rule)));
        }
        return record('surface');
      }
      case 'params': {
        for (const [k, val] of Object.entries(v)) {
          if (!(k in params!) || ['components', 'caveGenerators', 'relief', 'layers', 'extraBiomes', 'undergroundBiomes', 'surfaceRules', 'aquifer', 'climate'].includes(k)) throw new Error(`params.${k}: campo de terreno não suportado aqui`);
          setParam(k, val, r.id, at);
        }
        return record('params', Object.keys(v).join(','));
      }
      case 'aquifer': {
        const before = structuredClone(params!.aquifer);
        const next = { ...AQUIFER_DEFAULTS, ...(owned.aquifer ? (params!.aquifer as Json) : {}), enabled: true, ...v };
        if (owned.aquifer && JSON.stringify(owned.aquifer.after) !== JSON.stringify(params!.aquifer)) throw new Error('aquífero já ajustado por outra instância');
        params!.aquifer = next; owned.aquifer = { before: owned.aquifer?.before ?? before, after: structuredClone(next) };
        return record('aquifer');
      }
      case 'biome': {
        const rid = `${ns}:${id}`, path = biomePath(rid);
        if (existingBiomes.has(rid) && !(path in owned.resources)) throw new Error(`bioma ${rid} já existe e não é desta composição (IDs de instância são globais no projeto: renomeie a instância ou use {id,recipe} como prefixo)`);
        const from = typeof v.from === 'string' ? p.resources[biomePath(v.from)] : undefined;
        const { from: _f, ...values } = v;
        writeRes(path, mergeValues((from as Json) ?? biomeTemplate(), values));
        createdBiomes.push(rid); biomesByInst.set(r.id, [...(biomesByInst.get(r.id) ?? []), rid]);
        placeBiome(rid, (resolveTemplate(e.place ?? {}, scope, { ns, inst: r.id, dim: dimPath }) ?? {}) as Json, at);
        return record('biome', rid);
      }
      case 'vegetation': case 'ore': case 'spawn': case 'structure': case 'structure_set': {
        const [mod, list] = ITEM_LIST[e.to];
        let base: Json;
        if (e.to === 'vegetation') {
          const vk = String(v.kind ?? 'plant') as VegKind;
          if (!(VEG_KINDS as readonly string[]).includes(vk)) throw new Error(`vegetation.kind: ${VEG_KINDS.join('|')}`);
          base = newVegetation(vk, id, id) as unknown as Json;
        } else base = { ...structuredClone(({ ore: ORE_DEFAULTS, spawn: { ...SPAWN_DEFAULTS, entity: 'minecraft:pig' }, structure: { ...STRUCTURE_DEFAULTS, template: '' }, structure_set: { ...STRUCTURE_SET_DEFAULTS, structures: [] } } as Record<string, unknown>)[e.to] as Json), name: id };
        const item = { ...mergeValues(base, v), id, enabled: true } as Json;
        if ('biomes' in base && e.to !== 'structure_set' && (!Array.isArray(item.biomes) || !(item.biomes as unknown[]).length)) {
          item.biomes = targetBiomes();
          if (!(item.biomes as unknown[]).length) diags.push({ level: 'warning', path: at, message: 'sem biomas-alvo do projeto: informe "biomes" (evita alterar biomas vanilla globalmente)' });
        }
        if (e.to === 'vegetation' && item.altitude && isObj(item.altitude)) checkVertical((item.altitude as Json).minY as number, (item.altitude as Json).maxY as number, at);
        const m = (p.modules[mod] ?? {}) as Json;
        const items = [...(((m[list] as Json[]) ?? []))];
        if (items.some((x) => x.id === id)) throw new Error(`${e.to} ${id} já existe e não é desta composição (IDs de instância são globais no projeto: renomeie a instância ou use {id,recipe} como prefixo)`);
        items.push(item);
        p.modules[mod] = { ...m, [list]: items };
        owned.items[e.to].push(id);
        return record(e.to);
      }
      case 'resource': {
        const path = `data/${ns}/${e.kind}/${id}.json`;
        if (path in p.resources && !(path in owned.resources)) throw new Error(`${path} já existe e não é desta composição (IDs de instância são globais no projeto: renomeie a instância ou use {id,recipe} como prefixo)`);
        if (e.kind === 'worldgen/structure_set' && isObj(v.placement) && v.placement.salt === undefined) v.placement = { ...v.placement, salt: defaultSalt(ns, id) };
        writeRes(path, v);
        return record('resource', `${e.kind}/${id}`);
      }
    }
  }
  function pushOwned(key: string, item: Json, ownedList: string[]) {
    const list = params![key] as Json[];
    if (list.some((c) => c.id === item.id)) throw new Error(`${key} ${String(item.id)} já existe e não é desta composição (IDs de instância são globais no projeto: renomeie a instância ou use {id,recipe} como prefixo)`);
    list.push(item); ownedList.push(String(item.id));
  }
  function setParam(k: string, val: unknown, inst: string, at: string) {
    const prevSet = paramSetBy.get(k);
    if (prevSet && prevSet.value !== JSON.stringify(val)) { err(at, `parâmetro compartilhado "${k}" em conflito com ${prevSet.inst} (${prevSet.value} ≠ ${JSON.stringify(val)})`); return; }
    paramSetBy.set(k, { inst, value: JSON.stringify(val) });
    if (!(k in owned.params)) owned.params[k] = { before: structuredClone(params![k]), after: val };
    owned.params[k].after = val; params![k] = structuredClone(val);
  }
  function placeBiome(rid: string, place: Json, at: string) {
    const climate = Array.isArray(place.climate) ? place.climate as number[] : undefined;
    if (params) {
      if (place.primary) setParam('islandBiome', rid, rid, at);
      if (place.depth !== undefined) {
        (params.undergroundBiomes as Json[]).push({ biome: rid, minDepth: Number(place.depth), temperature: climate?.[0] ?? 0, humidity: climate?.[1] ?? 0 });
        owned.undergroundBiomes.push(rid);
      } else if (climate) {
        (params.extraBiomes as Json[]).push({ biome: rid, zone: place.zone ?? 'land', temperature: climate[0], humidity: climate[1] });
        owned.extraBiomes.push(rid);
      } else if (!place.primary) diags.push({ level: 'warning', path: at, message: `${rid} criado sem posição (place.climate|depth|primary)` });
      return;
    }
    const dp = nsRes?.dimension;
    if (!dp) throw new Error('JSON da dimensão importada ausente');
    const src = getAt(p.resources[dp], ['generator', 'biome_source']) as Json;
    const t = String(src?.type ?? '').replace(/^minecraft:/, '');
    let next: Json;
    if (t === 'fixed') next = { ...src, type: 'minecraft:checkerboard', biomes: [src.biome, rid], scale: 3 };
    else if (t === 'checkerboard' && Array.isArray(src.biomes)) next = { ...src, biomes: [...src.biomes, rid] };
    else if (t === 'multi_noise' && Array.isArray(src.biomes)) {
      const c = climate ?? [0, 0];
      next = { ...src, biomes: [...src.biomes, { biome: rid, parameters: { temperature: c[0], humidity: c[1], continentalness: 0, erosion: 0, weirdness: 0, depth: place.depth !== undefined ? Math.round(Number(place.depth) / 128 * 1000) / 1000 : 0, offset: 0 } }] };
    } else throw new Error(`biome_source ${t || '?'} não editável por módulo (preset/externo): use o editor avançado`);
    if (t === 'fixed') { delete next.biome; diags.push({ level: 'info', path: at, message: `biome_source fixed → checkerboard (bioma original preservado em primeiro)` }); }
    if (place.depth !== undefined && t !== 'multi_noise') diags.push({ level: 'warning', path: at, message: 'posição subterrânea exige multi_noise: bioma distribuído em checkerboard' });
    writeRes(dp, setAt(p.resources[dp], ['generator', 'biome_source'], next));
  }
  function bounds(): [number, number] {
    if (params) return [params.minY as number, (params.minY as number) + (params.height as number)];
    const n = nsRes?.noiseSettings ? getAt(p.resources[nsRes.noiseSettings], ['noise']) as Json : undefined;
    return [Number(n?.min_y ?? -64), Number(n?.min_y ?? -64) + Number(n?.height ?? 384)];
  }
  function checkVertical(a: number, b: number, at: string) {
    const [lo, hi] = bounds();
    if (typeof a !== 'number' || typeof b !== 'number' || a > b) throw new Error('faixa vertical inválida');
    if (a < lo || b > hi) err(at, `faixa Y${a}–${b} fora da dimensão (Y${lo}–${hi})`);
  }

  // interação de terreno: faixas superiores × pico estimado do relevo
  if (params) {
    const comps = params.components as Json[];
    const peak = (params.seaLevel as number) + (params.baseHeight as number) + (params.islandHeight as number)
      + comps.filter((c) => c.enabled !== false && (c.kind === 'mountains' || c.kind === 'ground')).reduce((s, c) => s + Math.max(0, Number(c.amplitude) || 0), 0)
      + (params.relief as Json[]).filter((x) => x.enabled !== false && x.op !== 'min').reduce((s, x) => s + Math.max(0, Number(x.amplitude) || 0), 0);
    for (const c of comps) if (owned.components.includes(String(c.id)) && (c.kind === 'floating' || c.kind === 'band') && (c.yMin as number) < peak)
      diags.push({ level: 'warning', path: `component/${String(c.id)}`, message: `faixa Y${c.yMin}–${c.yMax} pode tocar o relevo (pico estimado ≈ Y${Math.round(peak)})` });
    const bands = comps.filter((c) => owned.components.includes(String(c.id)) && (c.kind === 'floating' || c.kind === 'band'));
    for (let i = 0; i < bands.length; i++) for (let j = i + 1; j < bands.length; j++) if ((bands[i].yMin as number) < (bands[j].yMax as number) && (bands[j].yMin as number) < (bands[i].yMax as number))
      diags.push({ level: 'info', path: `component/${String(bands[j].id)}`, message: `sobrepõe ${String(bands[i].id)} (formas se fundem na união)` });
    const used = new Set([String(params.islandBiome), ...((params.extraBiomes as Json[]).map((b) => String(b.biome))), ...((params.undergroundBiomes as Json[]).map((b) => String(b.biome)))]);
    for (const b of createdBiomes) if (!used.has(b)) diags.push({ level: 'warning', path: b, message: 'bioma criado mas fora da distribuição' });
  }
  if (diags.some((d) => d.level === 'error')) return fail();

  for (const path of Object.keys(owned.resources)) {
    const now = p.resources[path];
    if (now === undefined) { delete owned.resources[path]; continue; }
    owned.resources[path].after = resourceSha(now);
  }
  const { owned: _o, inputSha256: _i, ...input } = state;
  const next: CompositionState = { ...structuredClone(input), owned, inputSha256: resourceSha(input) };
  const s2 = compositionStore(p);
  const idx = s2.compositions.findIndex((c) => c.id === state.id);
  s2.compositions = idx >= 0 ? s2.compositions.map((c, i) => (i === idx ? next : c)) : [...s2.compositions, next];
  let out: Project;
  try { out = parseProject(JSON.stringify(withStore(p, s2))); } catch (x) { err('project', (x as Error).message); return fail(); }
  return {
    ok: true, project: out, state: next, diagnostics: diags,
    instances: resolved.map((r) => ({ id: r.id, module: r.module.id, enabled: r.enabled, emitted: counts.get(r.id) ?? 0 })),
    emitted, touched: Object.keys(owned.resources).sort(),
  };
}

function emitApplies(e: EmitSpec, kind: 'generated' | 'imported') {
  if (e.when && e.when !== kind) return false;
  return kind === 'generated' || !GENERATED_ONLY.includes(e.to);
}

/** "@inst" → biomas criados pela instância; "@inst/local" → um bioma específico. */
function expandRefs(scope: Json, byInst: Map<string, string[]>, from: string, diags: Diagnostic[]): Json {
  const one = (s: string): string[] => {
    const [inst, local] = s.slice(1).split('/');
    const list = byInst.get(inst);
    if (!list) { diags.push({ level: 'error', path: from, message: `referência ${s}: instância sem biomas` }); return []; }
    return local ? list.filter((b) => b.endsWith(`_${local}`)) : list;
  };
  const out: Json = {};
  for (const [k, v] of Object.entries(scope)) {
    if (typeof v === 'string' && v.startsWith('@')) out[k] = one(v)[0] ?? '';
    else if (Array.isArray(v)) out[k] = v.flatMap((x) => (typeof x === 'string' && x.startsWith('@') ? one(x) : [x]));
    else out[k] = v;
  }
  return out;
}

/** Remove uma composição e tudo o que ela emitiu (a dimensão criada por ela é mantida, salvo removeDimension). */
export function removeComposition(project: Project, id: string, o: { force?: boolean; removeDimension?: boolean } = {}): { ok: boolean; project: Project; diagnostics: Diagnostic[] } {
  const store = compositionStore(project);
  const s = store.compositions.find((c) => c.id === id);
  if (!s) return { ok: false, project, diagnostics: [{ level: 'error', path: 'composition', message: `composição inexistente: ${id}` }] };
  const diags: Diagnostic[] = [];
  let p = uncompile(project, s, diags, o.force);
  if (diags.some((d) => d.level === 'error')) return { ok: false, project, diagnostics: diags };
  if (o.removeDimension && s.owned?.createdDimension) p = { ...p, dimensions: p.dimensions.filter((d) => d.id !== s.dimension) };
  const s2 = compositionStore(p);
  s2.compositions = s2.compositions.filter((c) => c.id !== id);
  return { ok: true, project: parseProject(JSON.stringify(withStore(p, s2))), diagnostics: diags };
}

/** Grava módulos/receitas do usuário na biblioteca do projeto (substitui o mesmo ID; built-in é protegido). */
export function saveToLibrary(project: Project, add: { modules?: ModuleDef[]; recipes?: RecipeDef[] }): Project {
  const reg = registryFor(project);
  const s = compositionStore(project);
  for (const m of add.modules ?? []) {
    if (reg.rawModule(m.id)?.origin === 'builtin') throw new Error(`${m.id}: ID built-in`);
    const { origin: _o, ...def } = m;
    s.library = [...s.library.filter((x) => x.id !== m.id), def as ModuleDef];
  }
  for (const r of add.recipes ?? []) {
    if (reg.hasRecipe(r.id) && reg.recipe(r.id).origin === 'builtin') throw new Error(`${r.id}: ID built-in`);
    const { origin: _o, ...def } = r;
    s.recipes = [...s.recipes.filter((x) => x.id !== r.id), def as RecipeDef];
  }
  const check = registryFor(withStore(project, s));
  if (check.warnings.length) throw new Error(check.warnings[0]);
  return withStore(project, s);
}
