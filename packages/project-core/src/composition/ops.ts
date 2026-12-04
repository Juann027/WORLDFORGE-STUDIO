// Operações incrementais de composição (as mesmas para editor, worldforge-patch, MCP/HTTP/CLI e Creation Kit).
// Cada operação altera só o estado da composição (parâmetros/instâncias) e recompila só essa composição.
import type { Project } from '../schema';
import { compileComposition, compositionStore, normalizeComposition, normalizeInstance, removeComposition, saveToLibrary, type CompileResult, type CompositionState, type Diagnostic } from './compiler';
import { validateModuleDef, type InstanceDoc, type ModuleDef, type RecipeDef } from './contract';
import { validateRecipeDef, type LibrarySource } from './registry';

export const COMPOSITION_OPS = ['composition.set', 'composition.remove', 'module.add', 'module.set', 'module.remove', 'module.replace', 'module.enable', 'module.move', 'library.save'] as const;
export type CompositionOpName = (typeof COMPOSITION_OPS)[number];

export interface CompositionOp {
  op: CompositionOpName;
  /** ID da composição (omitido = a única do projeto). */
  composition?: string;
  /** composition.set: documento worldforge-composition. */
  value?: unknown;
  /** Instância. */
  id?: string;
  module?: string;
  recipe?: string;
  params?: Record<string, unknown>;
  overrides?: InstanceDoc['overrides'];
  replace?: InstanceDoc['replace'];
  disable?: string[];
  enabled?: boolean;
  index?: number;
  to?: number;
  /** module.replace: mantém parâmetros com o mesmo nome no módulo novo. */
  keepParams?: boolean;
  /** Ignora edições manuais em recursos emitidos (só com revisão humana). */
  force?: boolean;
  removeDimension?: boolean;
  modules?: ModuleDef[];
  recipes?: RecipeDef[];
}

export const COMPOSITION_OPS_SCHEMA: Record<CompositionOpName, string> = {
  'composition.set': '{value:<worldforge-composition>,force?} — cria/substitui e compila',
  'composition.remove': '{composition?,removeDimension?} — desfaz tudo o que a composição gerou',
  'module.add': '{composition?,module|recipe,id?,params?,index?}',
  'module.set': '{composition?,id,params?(merge; null = padrão),overrides?,replace?,disable?} — só os parâmetros dados',
  'module.remove': '{composition?,id}',
  'module.replace': '{composition?,id,module,params?,keepParams?}',
  'module.enable': '{composition?,id,enabled}',
  'module.move': '{composition?,id,to}',
  'library.save': '{modules?:[worldforge-module],recipes?:[worldforge-recipe]} — biblioteca do projeto',
};

export interface OpResult { project: Project; result?: CompileResult; diagnostics: Diagnostic[]; composition?: string }

function pick(p: Project, id?: string): CompositionState {
  const list = compositionStore(p).compositions;
  if (id) { const s = list.find((c) => c.id === id); if (!s) throw new Error(`composição inexistente: ${id} (${list.map((c) => c.id).join(', ') || 'nenhuma'})`); return structuredClone(s); }
  if (list.length !== 1) throw new Error(`informe composition (${list.map((c) => c.id).join(', ') || 'nenhuma composição: use composition.set'})`);
  return structuredClone(list[0]);
}
const short = (d: Diagnostic[]) => d.filter((x) => x.level === 'error').slice(0, 8).map((x) => `${x.path}: ${x.message}`).join('; ');

/** Aplica uma operação; lança com erros concisos se a compilação falhar (nada muda). */
export function applyCompositionOp(p: Project, o: CompositionOp, extra: LibrarySource[] = []): OpResult {
  if (!(COMPOSITION_OPS as readonly string[]).includes(o.op)) throw new Error(`operação desconhecida: ${o.op}`);
  if (o.op === 'library.save') {
    (o.modules ?? []).forEach((m, i) => validateModuleDef(m, `modules/${i}`));
    (o.recipes ?? []).forEach((r, i) => validateRecipeDef(r, `recipes/${i}`));
    return { project: saveToLibrary(p, { modules: o.modules, recipes: o.recipes }), diagnostics: [] };
  }
  if (o.op === 'composition.remove') {
    const s = pick(p, o.composition);
    const r = removeComposition(p, s.id, { force: o.force, removeDimension: o.removeDimension });
    if (!r.ok) throw new Error(short(r.diagnostics));
    return { project: r.project, diagnostics: r.diagnostics, composition: s.id };
  }
  let state: CompositionState;
  let project = p;
  if (o.op === 'composition.set') {
    const doc = o.value as Record<string, unknown>;
    // módulos/receitas embutidos no documento entram na biblioteca do projeto (portabilidade)
    if (Array.isArray(doc?.library) || Array.isArray(doc?.recipes)) project = saveToLibrary(project, { modules: (doc.library ?? []) as ModuleDef[], recipes: (doc.recipes ?? []) as RecipeDef[] });
    state = normalizeComposition(doc, p.meta.namespace);
    const prev = compositionStore(project).compositions.find((c) => c.id === state.id);
    if (prev) state.owned = prev.owned;
  } else {
    state = pick(project, o.composition);
    const i = state.modules.findIndex((m) => m.id === o.id);
    const need = () => { if (i < 0) throw new Error(`instância inexistente: ${o.id} (${state.modules.map((m) => m.id).join(', ')})`); return state.modules[i]; };
    switch (o.op) {
      case 'module.add': {
        const taken = new Set(state.modules.map((m) => m.id!));
        const inst = normalizeInstance({ id: o.id, module: o.module, recipe: o.recipe, params: o.params, overrides: o.overrides, replace: o.replace, disable: o.disable, ...(o.enabled === false ? { enabled: false } : {}) }, 'module.add', taken);
        state.modules.splice(o.index ?? state.modules.length, 0, inst);
        break;
      }
      case 'module.set': {
        if (i < 0 && state.recipe) { // instância interna da receita base → overrides da composição
          state.overrides = { ...state.overrides, [o.id!]: { ...(state.overrides?.[o.id!] ?? {}), ...(o.params ?? {}) } };
          break;
        }
        const m = need();
        if (o.params) { const params: Record<string, unknown> = { ...(m.params ?? {}) }; for (const [k, v] of Object.entries(o.params)) { if (v === null) delete params[k]; else params[k] = v; } m.params = params; }
        if (o.overrides) m.overrides = { ...m.overrides, ...o.overrides };
        if (o.replace) m.replace = { ...m.replace, ...o.replace };
        if (o.disable) m.disable = o.disable;
        break;
      }
      case 'module.remove': {
        if (i < 0 && state.recipe) { state.disable = [...new Set([...(state.disable ?? []), o.id!])]; break; }
        need(); state.modules.splice(i, 1); break;
      }
      case 'module.replace': {
        if (!o.module) throw new Error('module obrigatório');
        if (i < 0 && state.recipe) { state.replace = { ...state.replace, [o.id!]: { module: o.module, params: o.params } }; break; }
        const m = need();
        state.modules[i] = { id: m.id, module: o.module, ...(m.enabled === false ? { enabled: false } : {}), params: { ...(o.keepParams ? m.params : {}), ...(o.params ?? {}) } };
        break;
      }
      case 'module.enable': {
        if (typeof o.enabled !== 'boolean') throw new Error('enabled obrigatório');
        if (i < 0 && state.recipe) { const d = new Set(state.disable ?? []); if (o.enabled) d.delete(o.id!); else d.add(o.id!); state.disable = [...d]; break; }
        const m = need(); if (o.enabled) delete m.enabled; else m.enabled = false; break;
      }
      case 'module.move': {
        const m = need(); state.modules.splice(i, 1); state.modules.splice(Math.max(0, Math.min(o.to ?? 0, state.modules.length)), 0, m); break;
      }
    }
  }
  const r = compileComposition(project, state, { extra, force: o.force });
  if (!r.ok) throw new Error(short(r.diagnostics) || 'composição inválida');
  return { project: r.project, result: r, diagnostics: r.diagnostics, composition: r.state.id };
}
