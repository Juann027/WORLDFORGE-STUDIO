// Receitas portáveis: capturar uma composição como receita, exportar com as dependências personalizadas
// (pacote worldforge-library) e importar noutro projeto com remapeamento de namespace.
import type { Project } from '../schema';
import { compositionStore, registryFor, saveToLibrary } from './compiler';
import { ID_RE, MODULE_FORMAT, RECIPE_FORMAT, validateModuleDef, type InstanceDoc, type ModuleDef, type ParamSpec, type RecipeDef } from './contract';
import { validateRecipeDef, type LibrarySource, type ModuleRegistry } from './registry';

export const LIBRARY_FORMAT = 'worldforge-library';
export interface LibraryBundle { format: typeof LIBRARY_FORMAT; version: 1; namespace: string; modules: ModuleDef[]; recipes: RecipeDef[] }

/** Receita a partir de uma composição do projeto (instâncias + parâmetros; nada de JSON gerado). */
export function recipeFromComposition(p: Project, composition: string, o: { id: string; title?: string; description?: string; params?: Record<string, ParamSpec> }): RecipeDef {
  if (!ID_RE.test(o.id)) throw new Error('id: namespace:nome');
  const s = compositionStore(p).compositions.find((c) => c.id === composition);
  if (!s) throw new Error(`composição inexistente: ${composition}`);
  const modules: InstanceDoc[] = [
    ...(s.recipe ? [{ id: 'base', recipe: s.recipe, ...(s.params ? { params: s.params } : {}), ...(s.overrides ? { overrides: s.overrides } : {}), ...(s.replace ? { replace: s.replace } : {}), ...(s.disable ? { disable: s.disable } : {}) }] : []),
    ...structuredClone(s.modules),
  ];
  const shared = s.shared ?? {};
  // parâmetros compartilhados viram explícitos nas instâncias que os usam (a receita fica autocontida)
  const reg = registryFor(p);
  for (const m of modules) if (m.module) for (const [k, v] of Object.entries(shared)) if (reg.module(m.module).params[k] && !(m.params && k in m.params)) m.params = { ...m.params, [k]: v };
  const r: RecipeDef = { format: RECIPE_FORMAT, version: 1, id: o.id, title: o.title ?? o.id, ...(o.description ? { description: o.description } : {}), namespace: p.meta.namespace, ...(o.params ? { params: o.params } : {}), ...(s.create ? { create: s.create } : {}), modules };
  return validateRecipeDef(r);
}

/** Pacote com a receita e todas as dependências não built-in (módulos personalizados, receitas aninhadas). */
export function exportRecipe(reg: ModuleRegistry, id: string, namespace: string): LibraryBundle {
  const recipes = new Map<string, RecipeDef>(), modules = new Map<string, ModuleDef>();
  const visitModule = (mid: string, depth = 0) => {
    const raw = reg.rawModule(mid);
    if (!raw) throw new Error(`módulo desconhecido: ${mid}`);
    if (raw.origin === 'builtin' || modules.has(mid)) return;
    const { origin: _o, ...def } = raw; modules.set(mid, def as ModuleDef);
    if (raw.extends && depth < 5) visitModule(raw.extends, depth + 1);
  };
  const visitRecipe = (rid: string, depth = 0) => {
    const r = reg.recipe(rid);
    if (r.origin === 'builtin' || recipes.has(rid)) return;
    if (depth > 4) throw new Error('receitas aninhadas além de 4 níveis');
    const { origin: _o, library: _l, ...def } = r; recipes.set(rid, def as RecipeDef);
    for (const m of r.modules) {
      if (m.module) visitModule(m.module);
      if (m.recipe) visitRecipe(m.recipe, depth + 1);
      for (const rep of Object.values(m.replace ?? {})) visitModule(rep.module);
    }
  };
  visitRecipe(id);
  if (!recipes.size) throw new Error(`${id} é built-in: não precisa ser exportada`);
  return { format: LIBRARY_FORMAT, version: 1, namespace, modules: [...modules.values()], recipes: [...recipes.values()] };
}

/** Troca o namespace de origem pelo de destino em IDs/referências (strings "ns:…", "#ns:…"); built-in e minecraft ficam. */
export function remapNamespace<T>(v: T, from: string, to: string): T {
  if (!from || from === to || ['minecraft', 'worldforge', 'neoforge', 'c'].includes(from)) return v;
  const re = new RegExp(`(^|[^a-z0-9_.-])${from.replace(/[.]/g, '\\.')}:`, 'g');
  const walk = (x: unknown): unknown => (typeof x === 'string' ? x.replace(re, `$1${to}:`) : Array.isArray(x) ? x.map(walk) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x);
  return walk(v) as T;
}

/** Lê worldforge-module | worldforge-recipe | worldforge-library e devolve definições já remapeadas para `namespace`. */
export function readLibraryFile(json: unknown, namespace: string): { modules: ModuleDef[]; recipes: RecipeDef[]; remapped: string | null } {
  const o = json as Record<string, unknown>;
  if (o?.format === MODULE_FORMAT) return { modules: [validateModuleDef(o)], recipes: [], remapped: null };
  if (o?.format === RECIPE_FORMAT) {
    const r = validateRecipeDef(o);
    const from = r.namespace ?? '';
    const mapped = remapNamespace(r, from, namespace);
    return { modules: mapped.library ?? [], recipes: [{ ...mapped, namespace }], remapped: from && from !== namespace ? from : null };
  }
  if (o?.format === LIBRARY_FORMAT && o.version === 1) {
    const from = typeof o.namespace === 'string' ? o.namespace : '';
    const b = remapNamespace(o as unknown as LibraryBundle, from, namespace);
    const modules = (b.modules ?? []).map((m, i) => validateModuleDef(m, `modules/${i}`));
    const recipes = (b.recipes ?? []).map((r, i) => ({ ...validateRecipeDef(r, `recipes/${i}`), namespace }));
    return { modules, recipes, remapped: from && from !== namespace ? from : null };
  }
  throw new Error(`formato não suportado (esperado ${MODULE_FORMAT}|${RECIPE_FORMAT}|${LIBRARY_FORMAT})`);
}

/** Importa para a biblioteca do projeto (remapeando) e devolve os IDs. */
export function importLibrary(p: Project, json: unknown, extra: LibrarySource[] = []): { project: Project; modules: string[]; recipes: string[]; remapped: string | null } {
  const r = readLibraryFile(json, p.meta.namespace);
  const project = saveToLibrary(p, r);
  const reg = registryFor(project, extra);
  for (const x of r.recipes) reg.recipe(x.id);
  for (const m of r.modules) reg.module(m.id);
  return { project, modules: r.modules.map((m) => m.id), recipes: r.recipes.map((x) => x.id), remapped: r.remapped };
}

/** Duplica uma receita (novo ID), opcionalmente com novos padrões de parâmetros expostos. */
export function duplicateRecipe(r: RecipeDef, id: string, defaults: Record<string, unknown> = {}): RecipeDef {
  if (!ID_RE.test(id)) throw new Error('id: namespace:nome');
  const { origin: _o, ...copy } = structuredClone(r);
  for (const [k, v] of Object.entries(defaults)) { if (!copy.params?.[k]) throw new Error(`parâmetro desconhecido: ${k}`); copy.params[k].default = v; }
  return validateRecipeDef({ ...copy, id, title: `${r.title} (cópia)` });
}

/** Módulo configurado do usuário: estende outro módulo com novos padrões (salvo para reuso). */
export function configuredModule(reg: ModuleRegistry, base: string, id: string, defaults: Record<string, unknown>, title?: string): ModuleDef {
  const b = reg.module(base);
  const params: ModuleDef['params'] = {};
  for (const [k, v] of Object.entries(defaults)) { if (!b.params[k]) throw new Error(`parâmetro desconhecido de ${base}: ${k}`); params[k] = { ...b.params[k], default: v }; }
  return validateModuleDef({ format: MODULE_FORMAT, version: 1, id, moduleVersion: '1.0.0', extends: base, category: b.category, title: title ?? `${b.title} (configurado)`, description: b.description, ai: b.ai, params, emit: [] });
}

export { saveToLibrary };
