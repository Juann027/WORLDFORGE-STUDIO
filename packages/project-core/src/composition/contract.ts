// 1.5 Worldgen Module System: contrato versionado, declarativo (JSON), sem código executável.
// Um módulo declara parâmetros tipados e "emissões" para os mecanismos nativos que o WorldForge já compila
// (componentes de densidade, cavernas, relevo, camadas, biomas, vegetação, minérios, estruturas, spawns,
// surface rules e recursos nativos). O compilador (compiler.ts) resolve, valida e aplica de forma determinística.

export const MODULE_FORMAT = 'worldforge-module';
export const RECIPE_FORMAT = 'worldforge-recipe';
export const COMPOSITION_FORMAT = 'worldforge-composition';
export const CONTRACT_VERSION = 1;

export const MODULE_CATEGORIES = ['terrain', 'underground', 'environment', 'surface', 'vegetation', 'structures', 'population'] as const;
export type ModuleCategory = (typeof MODULE_CATEGORIES)[number];

export const PARAM_TYPES = ['number', 'integer', 'boolean', 'string', 'enum', 'block', 'biome', 'entity', 'resource', 'range', 'pair', 'list', 'color'] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

export interface ParamSpec {
  type: ParamType;
  default: unknown;
  label?: string;
  /** Dica curta para IA (≤ 80 caracteres). */
  ai?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
  /** list: tipo dos itens (biome|block|entity|string|resource). */
  items?: 'biome' | 'block' | 'entity' | 'string' | 'resource';
  maxItems?: number;
  /** Escondido por padrão no editor (divulgação progressiva). */
  advanced?: boolean;
}

/**
 * Destinos de emissão. G = dimensão gerada (preset), I = dimensão importada (JSON nativo).
 * component (G/I) · cave (G) · relief (G) · layer (G) · surface (G/I) · params (G) · aquifer (G) · biome (G/I)
 * vegetation · ore · spawn · structure · structure_set (G/I, módulos do projeto) · resource (G/I, JSON nativo novo)
 */
export const EMIT_TARGETS = ['component', 'cave', 'relief', 'layer', 'surface', 'params', 'aquifer', 'biome', 'vegetation', 'ore', 'spawn', 'structure', 'structure_set', 'resource'] as const;
export type EmitTarget = (typeof EMIT_TARGETS)[number];
export const GENERATED_ONLY: readonly EmitTarget[] = ['cave', 'relief', 'layer', 'params', 'aquifer'];

export interface BiomePlacement {
  /** Superfície por clima (temperature, humidity em -1..1) → extraBiomes (G) / multi_noise ou checkerboard (I). */
  climate?: [unknown, unknown];
  zone?: 'land' | 'ocean';
  /** Subterrâneo: começa N blocos abaixo da superfície (G: undergroundBiomes; I: multi_noise depth). */
  depth?: unknown;
  /** Bioma principal da terra (G: islandBiome). */
  primary?: boolean;
}

export interface EmitSpec {
  to: EmitTarget;
  /** Só neste tipo de dimensão. */
  when?: 'generated' | 'imported';
  /** Expressão: emite só se verdadeira (ex.: "hanging"). */
  if?: string;
  /** ID local (a-z0-9_); o ID final é <instância>_<local>. */
  id?: string;
  value?: unknown;
  /** biome: posição na distribuição. */
  place?: BiomePlacement;
  /** resource: pasta nativa (worldgen/placed_feature…). */
  kind?: string;
  /** surface: modelo (surface rules) + parâmetros. */
  template?: string;
  params?: Record<string, unknown>;
  /** component (I): operação de combinação com o final_density nativo. */
  combine?: string;
}

export interface ModuleDef {
  format: typeof MODULE_FORMAT;
  version: 1;
  id: string;
  moduleVersion: string;
  category: ModuleCategory;
  title: string;
  description: string;
  /** Descrição compacta para IA (≤ 120 caracteres). */
  ai: string;
  tags?: string[];
  /** Herda tudo de outro módulo; params aqui substituem padrões/limites (módulo configurado do usuário). */
  extends?: string;
  params: Record<string, ParamSpec>;
  /** Capacidades oferecidas (ex.: terrain.ground, terrain.upper, caves, biomes, vegetation…). */
  provides?: string[];
  /** Capacidades exigidas (erro se ausentes) e recomendadas (aviso). */
  requires?: string[];
  recommends?: string[];
  /** Capacidades incompatíveis. */
  conflicts?: string[];
  /** Slot exclusivo: duas instâncias com o mesmo slot = erro (ex.: terrain.shape). */
  exclusive?: string;
  /** Tipos de dimensão aceitos (padrão: ambos, conforme as emissões). */
  targets?: ('generated' | 'imported')[];
  emit: EmitSpec[];
  visual?: { color?: string; preview?: 'terrain' | 'altitude' | 'caves' | 'biomes' | 'materials' | 'vegetation' | 'structures' | 'population' };
  /** Origem (preenchida pelo registro, nunca confiada da entrada). */
  origin?: 'builtin' | 'workspace' | 'project' | 'imported';
}

/** Instância numa composição/receita: módulo OU receita, parâmetros só onde diferem do padrão. */
export interface InstanceDoc {
  id?: string;
  module?: string;
  recipe?: string;
  enabled?: boolean;
  params?: Record<string, unknown>;
  /** Receita aninhada: parâmetros por instância interna, substituição de módulo e desativação. */
  overrides?: Record<string, Record<string, unknown>>;
  replace?: Record<string, { module: string; params?: Record<string, unknown> }>;
  disable?: string[];
  [param: string]: unknown;
}

export interface RecipeDef {
  format: typeof RECIPE_FORMAT;
  version: 1;
  id: string;
  title: string;
  description?: string;
  ai?: string;
  /** Namespace de origem (remapeado na importação). */
  namespace?: string;
  /** Parâmetros expostos da receita; instâncias os usam com "$nome". */
  params?: Record<string, ParamSpec>;
  /** Preset base sugerido ao criar a dimensão. */
  create?: { preset?: string; values?: Record<string, unknown> };
  modules: InstanceDoc[];
  /** Módulos personalizados embutidos (portabilidade). */
  library?: ModuleDef[];
  origin?: 'builtin' | 'workspace' | 'project' | 'imported';
}

/** Documento portátil e compacto (IA, offline, editor). */
export interface CompositionDoc {
  format: typeof COMPOSITION_FORMAT;
  version: 1;
  id?: string;
  dimension: string;
  /** Cria a dimensão se não existir (preset base + valores). */
  create?: { preset?: string; values?: Record<string, unknown> };
  /** Parâmetros compartilhados: valem para toda instância cujo módulo declara o mesmo nome (instância vence). */
  shared?: Record<string, unknown>;
  /** Receita base (instâncias sem prefixo) + parâmetros/overrides/substituições. */
  recipe?: string;
  params?: Record<string, unknown>;
  overrides?: InstanceDoc['overrides'];
  replace?: InstanceDoc['replace'];
  disable?: string[];
  modules?: InstanceDoc[];
  library?: ModuleDef[];
  recipes?: RecipeDef[];
  [category: string]: unknown;
}

export const ID_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
export const INSTANCE_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const LOCAL_RE = /^[a-z0-9_]{1,32}$/;

// ---------------------------------------------------------------- expressões (seguras, sem eval)

type Scope = Record<string, unknown>;
const FNS: Record<string, (...a: number[]) => number> = {
  min: Math.min, max: Math.max, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, sqrt: (x) => Math.sqrt(Math.max(0, x)),
  clamp: (x, a, b) => Math.min(b, Math.max(a, x)), lerp: (a, b, t) => a + (b - a) * t, log2: Math.log2,
};

/** Avalia aritmética: números, parâmetros (a, a.0 para range), + - * / %, comparações, && || !, ?:, funções de FNS. */
export function evalExpr(src: string, scope: Scope): unknown {
  if (src.length > 400) throw new Error('expressão longa demais');
  const toks = src.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*(?:\.\d+)?|&&|\|\||[<>=!]=|[-+*/%()<>,!?:]/g) ?? [];
  if (toks.join('') !== src.replace(/\s+/g, '')) throw new Error(`expressão inválida: ${src}`);
  let i = 0;
  const peek = () => toks[i], take = (t?: string) => { const x = toks[i++]; if (t && x !== t) throw new Error(`esperado ${t} em ${src}`); return x; };
  const num = (v: unknown) => { if (typeof v === 'boolean') return v ? 1 : 0; if (typeof v !== 'number') throw new Error(`não numérico em ${src}`); return v; };
  function primary(): unknown {
    const t = take();
    if (t === undefined) throw new Error(`fim inesperado em ${src}`);
    if (t === '(') { const v = ternary(); take(')'); return v; }
    if (t === '-') return -num(primary());
    if (t === '!') return !truthy(primary());
    if (/^\d/.test(t)) return Number(t);
    if (t === 'true' || t === 'false') return t === 'true';
    if (FNS[t] && peek() === '(') {
      take('('); const args: number[] = [];
      if (peek() !== ')') { do { args.push(num(ternary())); } while (peek() === ',' && take(',')); }
      take(')'); return FNS[t](...args);
    }
    const [name, idx] = t.split('.');
    if (!Object.hasOwn(scope, name)) throw new Error(`parâmetro desconhecido na expressão: ${name}`);
    const v = scope[name];
    return idx !== undefined ? (v as unknown[])[Number(idx)] : v;
  }
  const bin = (next: () => unknown, ops: string[], f: (op: string, a: unknown, b: unknown) => unknown) => () => {
    let a = next();
    while (ops.includes(peek())) { const op = take(); a = f(op, a, next()); }
    return a;
  };
  const mulE = bin(primary, ['*', '/', '%'], (op, a, b) => (op === '*' ? num(a) * num(b) : op === '/' ? num(a) / num(b) : num(a) % num(b)));
  const addE = bin(mulE, ['+', '-'], (op, a, b) => (op === '+' ? num(a) + num(b) : num(a) - num(b)));
  const cmpE = bin(addE, ['<', '>', '<=', '>=', '==', '!='], (op, a, b) => ({ '<': num(a) < num(b), '>': num(a) > num(b), '<=': num(a) <= num(b), '>=': num(a) >= num(b), '==': a === b, '!=': a !== b })[op]);
  const andE = bin(cmpE, ['&&'], (_o, a, b) => truthy(a) && truthy(b));
  const orE = bin(andE, ['||'], (_o, a, b) => truthy(a) || truthy(b));
  function ternary(): unknown { const c = orE(); if (peek() === '?') { take('?'); const a = ternary(); take(':'); const b = ternary(); return truthy(c) ? a : b; } return c; }
  const v = ternary();
  if (i !== toks.length) throw new Error(`expressão inválida: ${src}`);
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`resultado não finito: ${src}`);
  return typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v;
}
export const truthy = (v: unknown) => !(v === false || v === 0 || v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length));

/**
 * Resolve um modelo de emissão: {"$expr":"…"} → valor; "$param" → valor do parâmetro (inteiro); "$param.0" → item;
 * "{{id:x}}" → <instância>_x; "{{rid:x}}" → <ns>:<instância>_x; "{{ns}}", "{{dim}}", "{{inst}}"; {"$if":"…","then":…,"else":…}.
 */
export function resolveTemplate(v: unknown, scope: Scope, ctx: { ns: string; inst: string; dim: string }): unknown {
  if (typeof v === 'string') {
    if (/^\$[A-Za-z_][A-Za-z0-9_]*(\.\d+)?$/.test(v)) return evalExpr(v.slice(1), scope);
    return v.replace(/\{\{(id|rid):([a-z0-9_]+)\}\}|\{\{(ns|dim|inst)\}\}/g, (_m, k, local, b) =>
      k === 'id' ? `${ctx.inst}_${local}` : k === 'rid' ? `${ctx.ns}:${ctx.inst}_${local}` : b === 'ns' ? ctx.ns : b === 'dim' ? ctx.dim : ctx.inst);
  }
  if (Array.isArray(v)) return v.map((x) => resolveTemplate(x, scope, ctx)).filter((x) => x !== undefined);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.$expr === 'string') return evalExpr(o.$expr, scope);
    if (typeof o.$if === 'string') return truthy(evalExpr(o.$if, scope)) ? resolveTemplate(o.then, scope, ctx) : resolveTemplate(o.else, scope, ctx);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) { const r = resolveTemplate(x, scope, ctx); if (r !== undefined) out[k] = r; }
    return out;
  }
  return v;
}

// ---------------------------------------------------------------- validação do contrato

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

function checkKeys(v: unknown, path: string): void {
  if (Array.isArray(v)) v.forEach((x, i) => checkKeys(x, `${path}/${i}`));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (FORBIDDEN.has(k)) throw new Error(`${path}: chave proibida ${k}`); checkKeys(x, `${path}/${k}`); }
}

/** Valida a estrutura de um módulo (não as emissões resolvidas). Lança com caminho curto. */
export function validateModuleDef(m: unknown, path = 'module'): ModuleDef {
  if (!isObj(m) || m.format !== MODULE_FORMAT || m.version !== 1) throw new Error(`${path}: esperado {format:"${MODULE_FORMAT}",version:1}`);
  checkKeys(m, path);
  if (JSON.stringify(m).length > 64 * 1024) throw new Error(`${path}: módulo acima de 64 KiB`);
  if (typeof m.id !== 'string' || !ID_RE.test(m.id)) throw new Error(`${path}/id: esperado namespace:nome`);
  const allowed = ['format', 'version', 'id', 'moduleVersion', 'category', 'title', 'description', 'ai', 'tags', 'extends', 'params', 'provides', 'requires', 'recommends', 'conflicts', 'exclusive', 'targets', 'emit', 'visual', 'origin'];
  for (const k of Object.keys(m)) if (!allowed.includes(k)) throw new Error(`${path}/${k}: campo não suportado`);
  if (m.extends !== undefined && (typeof m.extends !== 'string' || !ID_RE.test(m.extends))) throw new Error(`${path}/extends: ID inválido`);
  if (!m.extends) {
    if (!(MODULE_CATEGORIES as readonly string[]).includes(m.category as string)) throw new Error(`${path}/category: ${MODULE_CATEGORIES.join('|')}`);
    if (!Array.isArray(m.emit) || !m.emit.length) throw new Error(`${path}/emit: lista não vazia`);
  }
  if (m.params !== undefined && !isObj(m.params)) throw new Error(`${path}/params: objeto`);
  for (const [k, s] of Object.entries((m.params ?? {}) as Record<string, unknown>)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k)) throw new Error(`${path}/params/${k}: nome inválido`);
    if (!isObj(s) || !(PARAM_TYPES as readonly string[]).includes(s.type as string)) throw new Error(`${path}/params/${k}/type: ${PARAM_TYPES.join('|')}`);
    if (!('default' in s)) throw new Error(`${path}/params/${k}/default: obrigatório`);
    const err = checkParam(s as unknown as ParamSpec, s.default);
    if (err) throw new Error(`${path}/params/${k}/default: ${err}`);
  }
  for (const [i, e] of ((m.emit ?? []) as unknown[]).entries()) {
    if (!isObj(e) || !(EMIT_TARGETS as readonly string[]).includes(e.to as string)) throw new Error(`${path}/emit/${i}/to: ${EMIT_TARGETS.join('|')}`);
    if (e.id !== undefined && (typeof e.id !== 'string' || !LOCAL_RE.test(e.id))) throw new Error(`${path}/emit/${i}/id: a-z0-9_`);
    if (e.when !== undefined && e.when !== 'generated' && e.when !== 'imported') throw new Error(`${path}/emit/${i}/when: generated|imported`);
    if (e.to === 'resource' && (typeof e.kind !== 'string' || !/^worldgen\/(placed_feature|configured_feature|configured_carver|density_function|noise|processor_list|template_pool|structure|structure_set)$/.test(e.kind)))
      throw new Error(`${path}/emit/${i}/kind: worldgen/<placed_feature|configured_feature|configured_carver|density_function|noise|processor_list|template_pool|structure|structure_set>`);
  }
  for (const k of ['provides', 'requires', 'recommends', 'conflicts', 'tags'] as const)
    if (m[k] !== undefined && (!Array.isArray(m[k]) || (m[k] as unknown[]).some((x) => typeof x !== 'string'))) throw new Error(`${path}/${k}: lista de strings`);
  return m as unknown as ModuleDef;
}

/** Erro curto se o valor não respeita a especificação; null se ok. */
export function checkParam(s: ParamSpec, v: unknown): string | null {
  const range = (x: number) => (s.min !== undefined && x < s.min) || (s.max !== undefined && x > s.max) ? `fora de ${s.min ?? '-∞'}..${s.max ?? '∞'}` : null;
  const rl = (x: unknown) => typeof x === 'string' && /^#?[a-z0-9_.-]+:[a-z0-9_./-]+(\[[a-z0-9_=,]*\])?$/.test(x);
  switch (s.type) {
    case 'number': return typeof v === 'number' && Number.isFinite(v) ? range(v) : 'esperado número';
    case 'integer': return Number.isInteger(v) ? range(v as number) : 'esperado inteiro';
    case 'boolean': return typeof v === 'boolean' ? null : 'esperado booleano';
    case 'string': return typeof v === 'string' && v.length <= 256 ? null : 'esperado texto';
    case 'enum': return s.options?.includes(v as string) ? null : `esperado ${s.options?.join('|')}`;
    case 'color': return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffff ? null : 'esperado cor RGB inteira';
    case 'block': case 'biome': case 'entity': case 'resource': return rl(v) || (v === '' && s.type === 'block') ? null : 'esperado namespace:id';
    case 'range': {
      if (!Array.isArray(v) || v.length !== 2 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) return 'esperado [min,max]';
      if (v[0] > v[1]) return 'min > max';
      return range(v[0]) ?? range(v[1]);
    }
    case 'pair': {
      if (!Array.isArray(v) || v.length !== 2 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) return 'esperado [a,b]';
      return range(v[0]) ?? range(v[1]);
    }
    case 'list': {
      if (!Array.isArray(v)) return 'esperado lista';
      if (v.length > (s.maxItems ?? 32)) return `máximo ${s.maxItems ?? 32} itens`;
      if (s.items && s.items !== 'string' && v.some((x) => !rl(x) && !(typeof x === 'string' && x.startsWith('@')))) return 'itens: namespace:id';
      return v.some((x) => typeof x !== 'string') ? 'itens: texto' : null;
    }
  }
}
