// 1.3: surface rules nativas — inspeção legível, edição ordenada, modelos reutilizáveis e avaliação APROXIMADA de colunas.
// Regras/condições desconhecidas ficam intactas (só leitura).
import { isObject } from './json';
import { getAt, setAt, type JsonPath } from './density';

const norm = (t: unknown) => (typeof t === 'string' ? (t.includes(':') ? t : `minecraft:${t}`) : '');
const blockName = (s: unknown) => (isObject(s) ? `${String(s.Name)}${isObject(s.Properties) ? `[${Object.entries(s.Properties).map(([k, v]) => `${k}=${v}`).join(',')}]` : ''}` : '?');
const anchor = (a: unknown) => (isObject(a) ? ('absolute' in a ? `Y ${a.absolute}` : 'above_bottom' in a ? `fundo+${a.above_bottom}` : 'below_top' in a ? `topo−${a.below_top}` : '?') : '?');

/** Descrição curta de uma condição de surface rule. */
export function describeCondition(c: unknown): string {
  if (!isObject(c)) return '?';
  switch (norm(c.type)) {
    case 'minecraft:stone_depth': return `${c.surface_type === 'ceiling' ? 'teto' : 'piso'} (prof. ${c.offset}${c.add_surface_depth ? ' + surface_depth' : ''}${c.secondary_depth_range ? ` + ruído ${c.secondary_depth_range}` : ''})`;
    case 'minecraft:water': return `acima da água (offset ${c.offset}${c.surface_depth_multiplier ? `, ×${c.surface_depth_multiplier}` : ''})`;
    case 'minecraft:y_above': return `Y ≥ ${anchor(c.anchor)}${c.surface_depth_multiplier ? ` (×${c.surface_depth_multiplier})` : ''}`;
    case 'minecraft:vertical_gradient': return `gradiente ${anchor(c.true_at_and_below)} → ${anchor(c.false_at_and_above)}`;
    case 'minecraft:biome': return `bioma ∈ {${(c.biome_is as string[] ?? []).join(', ')}}`;
    case 'minecraft:noise_threshold': return `ruído ${c.noise} ∈ [${c.min_threshold}, ${Number(c.max_threshold) > 1e300 ? '∞' : c.max_threshold}]`;
    case 'minecraft:not': return `NÃO ${describeCondition(c.invert)}`;
    case 'minecraft:steep': return 'encosta íngreme';
    case 'minecraft:hole': return 'buraco';
    case 'minecraft:above_preliminary_surface': return 'acima da superfície preliminar';
    case 'minecraft:temperature': return 'frio';
    default: return `${String(c.type)} (preservado)`;
  }
}

export interface SurfaceRuleView { path: JsonPath; kind: 'sequence' | 'condition' | 'block' | 'bandlands' | 'unknown'; label: string; block?: string; children: SurfaceRuleView[] }

/** Árvore legível da surface rule (sem copiar o JSON). */
export function inspectSurfaceRule(rule: unknown, path: JsonPath = []): SurfaceRuleView {
  if (!isObject(rule)) return { path, kind: 'unknown', label: 'inválida', children: [] };
  switch (norm(rule.type)) {
    case 'minecraft:sequence': return { path, kind: 'sequence', label: `sequência (${(rule.sequence as unknown[] ?? []).length})`, children: (rule.sequence as unknown[] ?? []).map((r, i) => inspectSurfaceRule(r, [...path, 'sequence', i])) };
    case 'minecraft:condition': return { path, kind: 'condition', label: `se ${describeCondition(rule.if_true)}`, children: [inspectSurfaceRule(rule.then_run, [...path, 'then_run'])] };
    case 'minecraft:block': return { path, kind: 'block', label: blockName(rule.result_state), block: blockName(rule.result_state), children: [] };
    case 'minecraft:bandlands': return { path, kind: 'bandlands', label: 'faixas de terracota (badlands)', children: [] };
    default: return { path, kind: 'unknown', label: `${String(rule.type)} (preservado)`, children: [] };
  }
}

/** Todos os blocos produzidos pela regra (para dependências/paleta). */
export function surfaceRuleBlocks(rule: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: SurfaceRuleView) => { if (v.block) out.add(v.block); v.children.forEach(walk); };
  walk(inspectSurfaceRule(rule));
  return [...out].sort();
}

// ---------------------------------------------------------------- modelos

export const SURFACE_TEMPLATES = ['floor', 'subsurface', 'ceiling', 'underwater_floor', 'height_band', 'biome', 'noise', 'steep', 'gradient'] as const;
export type SurfaceTemplate = (typeof SURFACE_TEMPLATES)[number];
export const SURFACE_TEMPLATE_LABELS: Record<SurfaceTemplate, string> = {
  floor: 'Superfície do solo (bloco do topo)', subsurface: 'Camada sob a superfície (profundidade variável)', ceiling: 'Teto / face inferior de ilhas e saliências',
  underwater_floor: 'Fundo sob a água', height_band: 'Material por altura (faixa Y)', biome: 'Material por bioma', noise: 'Material por ruído (manchas)',
  steep: 'Encostas íngremes', gradient: 'Transição gradual em Y (ex.: deepslate)',
};
export interface SurfaceTemplateParams { block: string; depth?: number; variable?: boolean; secondary?: number; fromY?: number; toY?: number; biomes?: string[]; noise?: string; min?: number; max?: number; surface?: 'floor' | 'ceiling'; randomName?: string }

const state = (s: string) => {
  const m = /^([^[]+)(?:\[(.*)\])?$/.exec(s.trim());
  if (!m) return { Name: s };
  const props = m[2] ? Object.fromEntries(m[2].split(',').filter(Boolean).map((kv) => kv.split('=').map((x) => x.trim()) as [string, string])) : null;
  return props && Object.keys(props).length ? { Name: m[1], Properties: props } : { Name: m[1] };
};
export const blockRule = (block: string) => ({ type: 'minecraft:block', result_state: state(block) });
const cond = (c: unknown, then: unknown) => ({ type: 'minecraft:condition', if_true: c, then_run: then });
const depth = (offset: number, surface: 'floor' | 'ceiling', add = false, secondary = 0) => ({ type: 'minecraft:stone_depth', offset, add_surface_depth: add, secondary_depth_range: secondary, surface_type: surface });

/** Regra nativa a partir de um modelo (sempre tipos vanilla do 1.21.1). */
export function buildSurfaceRule(t: SurfaceTemplate, o: SurfaceTemplateParams): unknown {
  const b = blockRule(o.block);
  switch (t) {
    case 'floor': return cond(depth(0, 'floor'), b);
    case 'subsurface': return cond(depth(o.depth ?? 0, 'floor', o.variable ?? true, o.secondary ?? 0), b);
    case 'ceiling': return cond(depth(o.depth ?? 0, 'ceiling', o.variable ?? false, o.secondary ?? 0), b);
    case 'underwater_floor': return cond(depth(0, 'floor'), cond({ type: 'minecraft:not', invert: { type: 'minecraft:water', offset: -1, surface_depth_multiplier: 0, add_stone_depth: false } }, b));
    case 'height_band': return cond({ type: 'minecraft:y_above', anchor: { absolute: o.fromY ?? 0 }, surface_depth_multiplier: 0, add_stone_depth: false },
      cond({ type: 'minecraft:not', invert: { type: 'minecraft:y_above', anchor: { absolute: o.toY ?? 256 }, surface_depth_multiplier: 0, add_stone_depth: false } }, o.surface ? cond(depth(o.depth ?? 0, o.surface, o.variable ?? false), b) : b));
    case 'biome': return cond({ type: 'minecraft:biome', biome_is: o.biomes ?? [] }, o.surface ? cond(depth(o.depth ?? 0, o.surface, o.variable ?? false), b) : b);
    case 'noise': return cond({ type: 'minecraft:noise_threshold', noise: o.noise ?? 'minecraft:surface', min_threshold: o.min ?? 0, max_threshold: o.max ?? Number.MAX_VALUE }, o.surface ? cond(depth(o.depth ?? 0, o.surface, o.variable ?? false), b) : b);
    case 'steep': return cond({ type: 'minecraft:steep' }, cond(depth(o.depth ?? 0, 'floor', o.variable ?? true), b));
    case 'gradient': return cond({ type: 'minecraft:vertical_gradient', random_name: o.randomName ?? 'worldforge:gradient', true_at_and_below: { absolute: o.fromY ?? 0 }, false_at_and_above: { absolute: o.toY ?? 8 } }, b);
  }
}

/** Caminho da lista `sequence` principal (raiz sequence) ou null. */
const seqOf = (rule: unknown, path: JsonPath) => { const n = getAt(rule, path); return isObject(n) && norm(n.type) === 'minecraft:sequence' && Array.isArray(n.sequence) ? (n.sequence as unknown[]) : null; };

/** Insere `child` na sequência em `seqPath` (raiz não-sequência vira sequência [child, original]). */
export function insertSurfaceRule(rule: unknown, seqPath: JsonPath, index: number, child: unknown): unknown {
  const seq = seqOf(rule, seqPath);
  if (!seq) {
    if (seqPath.length) throw new Error('O destino não é uma sequência.');
    return { type: 'minecraft:sequence', sequence: index <= 0 ? [child, rule] : [rule, child] };
  }
  const c = [...seq]; c.splice(Math.max(0, Math.min(index, c.length)), 0, child);
  return setAt(rule, [...seqPath, 'sequence'], c);
}
export function moveSurfaceRule(rule: unknown, seqPath: JsonPath, from: number, to: number): unknown {
  const seq = seqOf(rule, seqPath);
  if (!seq || from < 0 || from >= seq.length || to < 0 || to >= seq.length) return rule;
  const c = [...seq]; const [x] = c.splice(from, 1); c.splice(to, 0, x);
  return setAt(rule, [...seqPath, 'sequence'], c);
}
export function removeSurfaceRule(rule: unknown, seqPath: JsonPath, index: number): unknown {
  const seq = seqOf(rule, seqPath);
  if (!seq) throw new Error('O destino não é uma sequência.');
  return setAt(rule, [...seqPath, 'sequence'], seq.filter((_, i) => i !== index));
}
/** Troca o bloco de um nó `block`. */
export function setSurfaceBlock(rule: unknown, path: JsonPath, block: string): unknown { return setAt(rule, [...path, 'result_state'], state(block)); }

// ---------------------------------------------------------------- avaliação APROXIMADA

export interface SurfaceContext {
  y: number; minY: number; maxY: number;
  /** blocos sólidos acima (0 = topo exposto ao piso) e abaixo (0 = face exposta ao teto). */
  floorDepth: number; ceilingDepth: number;
  /** Y do topo da água acima da superfície (ou -∞ se não há água). */
  waterHeight: number;
  /** Y do bloco de superfície da coluna. */
  surfaceY: number;
  biome?: string;
  surfaceDepth?: number;
  noise?: (id: string) => number;
  random?: (name: string, y: number) => number;
}

function anchorY(a: unknown, ctx: SurfaceContext): number {
  if (!isObject(a)) return 0;
  if ('absolute' in a) return Number(a.absolute);
  if ('above_bottom' in a) return ctx.minY + Number(a.above_bottom);
  if ('below_top' in a) return ctx.maxY - 1 - Number(a.below_top);
  return 0;
}

export class SurfaceEvaluator {
  readonly approximations = new Set<string>();
  test(c: unknown, ctx: SurfaceContext): boolean {
    if (!isObject(c)) return false;
    const sd = ctx.surfaceDepth ?? 4;
    switch (norm(c.type)) {
      case 'minecraft:stone_depth': {
        const d = c.surface_type === 'ceiling' ? ctx.ceilingDepth : ctx.floorDepth;
        const extra = (c.add_surface_depth ? sd : 0) + (Number(c.secondary_depth_range) ? Math.round(((ctx.noise?.('minecraft:surface_secondary') ?? 0) + 1) / 2 * Number(c.secondary_depth_range)) : 0);
        return d <= Number(c.offset) + extra;
      }
      case 'minecraft:water': { if (ctx.waterHeight === -Infinity) return true; return ctx.y + ctx.floorDepth * (c.add_stone_depth ? 1 : 0) >= ctx.waterHeight + Number(c.offset) + sd * Number(c.surface_depth_multiplier ?? 0); }
      case 'minecraft:y_above': return ctx.y + (c.add_stone_depth ? ctx.floorDepth : 0) >= anchorY(c.anchor, ctx) + sd * Number(c.surface_depth_multiplier ?? 0);
      case 'minecraft:vertical_gradient': {
        const lo = anchorY(c.true_at_and_below, ctx), hi = anchorY(c.false_at_and_above, ctx);
        if (ctx.y <= lo) return true; if (ctx.y >= hi) return false;
        const r = ctx.random?.(String(c.random_name), ctx.y) ?? 0.5;
        return r < 1 - (ctx.y - lo) / (hi - lo);
      }
      case 'minecraft:biome': return !!ctx.biome && (c.biome_is as string[] ?? []).includes(ctx.biome);
      case 'minecraft:noise_threshold': { const v = ctx.noise?.(String(c.noise)) ?? 0; return v >= Number(c.min_threshold) && v <= Number(c.max_threshold); }
      case 'minecraft:not': return !this.test(c.invert, ctx);
      case 'minecraft:above_preliminary_surface': return ctx.y >= ctx.surfaceY - 8;
      case 'minecraft:steep': case 'minecraft:hole': case 'minecraft:temperature': this.approximations.add(`${norm(c.type)} ≈ falso`); return false;
      default: this.approximations.add(`${String(c.type)} não avaliada`); return false;
    }
  }
  /** Bloco aplicado (null = mantém default_block). */
  run(rule: unknown, ctx: SurfaceContext): string | null {
    if (!isObject(rule)) return null;
    switch (norm(rule.type)) {
      case 'minecraft:block': return blockName(rule.result_state);
      case 'minecraft:sequence': for (const r of (rule.sequence as unknown[]) ?? []) { const b = this.run(r, ctx); if (b) return b; } return null;
      case 'minecraft:condition': return this.test(rule.if_true, ctx) ? this.run(rule.then_run, ctx) : null;
      case 'minecraft:bandlands': this.approximations.add('bandlands ≈ terracota'); return 'minecraft:terracotta';
      default: return null;
    }
  }
}
