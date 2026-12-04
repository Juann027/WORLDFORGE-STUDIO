// Registro de módulos e receitas: built-in (somente leitura) ⊕ workspace ⊕ projeto ⊕ importados.
// Resolve `extends` (módulo configurado do usuário) com profundidade limitada e detecção de ciclo.
import builtinTerrain from './library/terrain.json';
import builtinUnderground from './library/underground.json';
import builtinEnvironment from './library/environment.json';
import builtinSurface from './library/surface.json';
import builtinVegetation from './library/vegetation.json';
import builtinStructures from './library/structures.json';
import builtinPopulation from './library/population.json';
import builtinRecipes from './library/recipes.json';
import { ID_RE, MODULE_CATEGORIES, RECIPE_FORMAT, validateModuleDef, type ModuleCategory, type ModuleDef, type ParamSpec, type RecipeDef } from './contract';

type Origin = NonNullable<ModuleDef['origin']>;
export interface LibrarySource { origin: Origin; modules?: unknown[]; recipes?: unknown[] }

const BUILTIN_MODULES = [builtinTerrain, builtinUnderground, builtinEnvironment, builtinSurface, builtinVegetation, builtinStructures, builtinPopulation].flat() as unknown[];

export function validateRecipeDef(r: unknown, path = 'recipe'): RecipeDef {
  const o = r as Record<string, unknown>;
  if (!o || typeof o !== 'object' || o.format !== RECIPE_FORMAT || o.version !== 1) throw new Error(`${path}: esperado {format:"${RECIPE_FORMAT}",version:1}`);
  if (typeof o.id !== 'string' || !ID_RE.test(o.id)) throw new Error(`${path}/id: namespace:nome`);
  if (!Array.isArray(o.modules) || !o.modules.length || o.modules.length > 64) throw new Error(`${path}/modules: 1..64 instâncias`);
  if (JSON.stringify(o).length > 256 * 1024) throw new Error(`${path}: receita acima de 256 KiB`);
  for (const k of Object.keys(o)) if (!['format', 'version', 'id', 'title', 'description', 'ai', 'namespace', 'params', 'create', 'modules', 'library', 'origin'].includes(k)) throw new Error(`${path}/${k}: campo não suportado`);
  (o.library as unknown[] | undefined)?.forEach((m, i) => validateModuleDef(m, `${path}/library/${i}`));
  return o as unknown as RecipeDef;
}

export class ModuleRegistry {
  private raw = new Map<string, ModuleDef>();
  private recipesById = new Map<string, RecipeDef>();
  private cache = new Map<string, ModuleDef>();
  readonly warnings: string[] = [];

  constructor(sources: LibrarySource[] = []) {
    this.add({ origin: 'builtin', modules: BUILTIN_MODULES, recipes: builtinRecipes as unknown[] });
    for (const s of sources) this.add(s);
  }

  add(s: LibrarySource) {
    for (const [i, m] of (s.modules ?? []).entries()) {
      try {
        const def = validateModuleDef(structuredClone(m), `${s.origin}/modules/${i}`);
        if (this.raw.get(def.id)?.origin === 'builtin' && s.origin !== 'builtin') { this.warnings.push(`${def.id}: ID built-in não pode ser substituído`); continue; }
        this.raw.set(def.id, { ...def, origin: s.origin });
      } catch (e) { this.warnings.push((e as Error).message); }
    }
    for (const [i, r] of (s.recipes ?? []).entries()) {
      try {
        const def = validateRecipeDef(structuredClone(r), `${s.origin}/recipes/${i}`);
        if (this.recipesById.get(def.id)?.origin === 'builtin' && s.origin !== 'builtin') { this.warnings.push(`${def.id}: ID built-in não pode ser substituído`); continue; }
        this.recipesById.set(def.id, { ...def, origin: s.origin });
        if (def.library?.length) this.add({ origin: s.origin, modules: def.library });
      } catch (e) { this.warnings.push((e as Error).message); }
    }
    this.cache.clear();
  }

  has(id: string) { return this.raw.has(id); }
  hasRecipe(id: string) { return this.recipesById.has(id); }

  /** Módulo efetivo (extends resolvido). */
  module(id: string, stack: string[] = []): ModuleDef {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const m = this.raw.get(id);
    if (!m) throw new Error(`módulo desconhecido: ${id}${suggest(id, [...this.raw.keys()])}`);
    if (!m.extends) { this.cache.set(id, m); return m; }
    if (stack.includes(id) || stack.length > 4) throw new Error(`extends cíclico ou profundo demais: ${[...stack, id].join(' → ')}`);
    const base = this.module(m.extends, [...stack, id]);
    const params: Record<string, ParamSpec> = structuredClone(base.params);
    for (const [k, s] of Object.entries(m.params ?? {})) {
      if (!params[k]) throw new Error(`${id}: parâmetro ${k} não existe em ${base.id}`);
      params[k] = { ...params[k], ...s, type: params[k].type };
    }
    const out: ModuleDef = {
      ...base, ...m, params, category: base.category, emit: m.emit?.length ? m.emit : base.emit,
      provides: m.provides ?? base.provides, requires: m.requires ?? base.requires, recommends: m.recommends ?? base.recommends,
      conflicts: m.conflicts ?? base.conflicts, exclusive: m.exclusive ?? base.exclusive, targets: m.targets ?? base.targets, visual: m.visual ?? base.visual,
    };
    this.cache.set(id, out);
    return out;
  }

  recipe(id: string): RecipeDef {
    const r = this.recipesById.get(id);
    if (!r) throw new Error(`receita desconhecida: ${id}${suggest(id, [...this.recipesById.keys()])}`);
    return r;
  }

  modules(): ModuleDef[] {
    return [...this.raw.keys()].sort((a, b) => order(this.raw.get(a)!) - order(this.raw.get(b)!) || a.localeCompare(b)).flatMap((id) => { try { return [this.module(id)]; } catch { return []; } });
  }
  recipes(): RecipeDef[] { return [...this.recipesById.values()].sort((a, b) => a.id.localeCompare(b.id)); }
  /** Definição crua (para exportar um módulo do usuário exatamente como foi salvo). */
  rawModule(id: string) { return this.raw.get(id); }
}
const order = (m: ModuleDef) => (MODULE_CATEGORIES as readonly string[]).indexOf(m.category ?? 'terrain');

function suggest(id: string, ids: string[]): string {
  const tail = id.split(':').pop() ?? id;
  const near = ids.filter((x) => x.includes(tail.slice(0, 5)) || tail.includes((x.split(':').pop() ?? '').slice(0, 5))).slice(0, 3);
  return near.length ? ` (quis dizer ${near.join(', ')}?)` : ' (list_worldgen_modules)';
}

// ---------------------------------------------------------------- descoberta compacta (IA)

export interface ModuleQuery { category?: ModuleCategory | string; capability?: string; q?: string; offset?: number; limit?: number; origin?: string }
/** Uma linha por módulo: id, categoria, provides e descrição compacta. Paginação e filtros. */
export function discoverModules(reg: ModuleRegistry, f: ModuleQuery = {}) {
  const q = f.q?.toLowerCase();
  const all = reg.modules().filter((m) => (!f.category || m.category === f.category) && (!f.capability || m.provides?.some((c) => c === f.capability || c.startsWith(f.capability + '.')))
    && (!f.origin || m.origin === f.origin)
    && (!q || [m.id, m.title, m.ai, ...(m.tags ?? []), ...(m.provides ?? [])].join(' ').toLowerCase().includes(q)));
  const offset = f.offset ?? 0, limit = Math.min(f.limit ?? 40, 100);
  return { total: all.length, offset, items: all.slice(offset, offset + limit).map((m) => ({ id: m.id, cat: m.category, ai: m.ai, provides: m.provides ?? [] })), ...(offset + limit < all.length ? { next: offset + limit } : {}) };
}

/** Contrato de parâmetros compacto: {nome: "tipo default [min..max] dica"} (paramsOnly) ou completo. */
export function moduleSchema(reg: ModuleRegistry, id: string, o: { paramsOnly?: boolean; advanced?: boolean } = {}) {
  const m = reg.module(id);
  const params = Object.fromEntries(Object.entries(m.params).filter(([, s]) => o.advanced !== false || !s.advanced).map(([k, s]) => [k, compactParam(s)]));
  if (o.paramsOnly) return { id: m.id, params };
  return {
    id: m.id, version: m.moduleVersion, category: m.category, ai: m.ai, params, provides: m.provides ?? [], requires: m.requires ?? [], recommends: m.recommends ?? [],
    conflicts: m.conflicts ?? [], exclusive: m.exclusive, targets: m.targets ?? targetsOf(m), origin: m.origin,
  };
}
export function compactParam(s: ParamSpec): string {
  const lim = s.min !== undefined || s.max !== undefined ? ` [${s.min ?? ''}..${s.max ?? ''}]` : '';
  const opts = s.options ? ` (${s.options.join('|')})` : '';
  return `${s.type}${s.items ? '<' + s.items + '>' : ''} ${JSON.stringify(s.default)}${lim}${opts}${s.unit ? ' ' + s.unit : ''}${s.ai ? ' — ' + s.ai : ''}${s.advanced ? ' *adv' : ''}`;
}
export function targetsOf(m: ModuleDef): ('generated' | 'imported')[] {
  const GEN_ONLY = ['cave', 'relief', 'layer', 'params', 'aquifer'];
  const imp = m.emit.some((e) => e.when === 'imported' || (e.when !== 'generated' && !GEN_ONLY.includes(e.to)));
  const gen = m.emit.some((e) => e.when !== 'imported');
  return [...(gen ? ['generated' as const] : []), ...(imp ? ['imported' as const] : [])];
}
