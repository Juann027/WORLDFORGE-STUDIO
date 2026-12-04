// 1.3: density functions nativas (Minecraft 1.21.1) — inspeção, edição cirúrgica, composição de componentes e avaliação
// APROXIMADA para preview. O JSON nativo é sempre a fonte: nós desconhecidos ficam intactos; a geração autoritativa é a
// do Minecraft (Bridge). Nenhum gerador de chunks próprio.
import { isObject } from './json';

export type DensityJson = unknown;
export type JsonPath = (string | number)[];

export type DensityArgKind = 'density' | 'number' | 'int' | 'noise' | 'enum' | 'string' | 'spline' | 'densityList';
export interface DensityArg { key: string; kind: DensityArgKind; label?: string; options?: string[]; min?: number; max?: number; def?: unknown }
export interface DensityNodeSpec { type: string; label: string; group: 'constante' | 'aritmética' | 'ruído' | 'vertical' | 'escolha' | 'cache' | 'blend' | 'especial'; args: DensityArg[]; tip: string }

const D = (key: string, label?: string): DensityArg => ({ key, kind: 'density', label });
const N = (key: string, def?: number, label?: string): DensityArg => ({ key, kind: 'number', def, label });
const unary = (t: string, label: string, tip: string): DensityNodeSpec => ({ type: `minecraft:${t}`, label, group: 'aritmética', args: [D('argument')], tip });
const cache = (t: string, label: string, tip: string): DensityNodeSpec => ({ type: `minecraft:${t}`, label, group: 'cache', args: [D('argument')], tip });

/** Tipos de density function do 1.21.1 com os campos dos codecs. Tipos fora da lista são preservados verbatim. */
export const DENSITY_NODE_SPECS: readonly DensityNodeSpec[] = [
  { type: 'minecraft:constant', label: 'Constante', group: 'constante', args: [N('argument', 0, 'valor')], tip: 'Valor fixo. No JSON também aparece como número puro.' },
  { type: 'minecraft:add', label: 'Soma', group: 'aritmética', args: [D('argument1'), D('argument2')], tip: 'a + b' },
  { type: 'minecraft:mul', label: 'Multiplicação', group: 'aritmética', args: [D('argument1'), D('argument2')], tip: 'a × b' },
  { type: 'minecraft:min', label: 'Mínimo (interseção)', group: 'aritmética', args: [D('argument1'), D('argument2')], tip: 'min(a, b): sólido só onde ambos são sólidos.' },
  { type: 'minecraft:max', label: 'Máximo (união)', group: 'aritmética', args: [D('argument1'), D('argument2')], tip: 'max(a, b): sólido onde qualquer um é sólido.' },
  unary('abs', 'Valor absoluto', '|a|'), unary('square', 'Quadrado', 'a²'), unary('cube', 'Cubo', 'a³'),
  unary('half_negative', 'Metade negativa', 'a < 0 ? a/2 : a'), unary('quarter_negative', 'Quarto negativo', 'a < 0 ? a/4 : a'),
  unary('squeeze', 'Squeeze', 'clamp(a,-1,1); x/2 - x³/24'),
  { type: 'minecraft:clamp', label: 'Clamp', group: 'aritmética', args: [D('input'), N('min', -1), N('max', 1)], tip: 'Limita a [min, max].' },
  { type: 'minecraft:y_clamped_gradient', label: 'Gradiente vertical', group: 'vertical', args: [{ key: 'from_y', kind: 'int', def: 0 }, { key: 'to_y', kind: 'int', def: 256 }, N('from_value', 1), N('to_value', -1)], tip: 'Valor interpolado em Y entre from_y e to_y (constante fora).' },
  { type: 'minecraft:range_choice', label: 'Escolha por faixa', group: 'escolha', args: [D('input'), N('min_inclusive', 0), N('max_exclusive', 1), D('when_in_range'), D('when_out_of_range')], tip: 'input ∈ [min, max) ? a : b' },
  { type: 'minecraft:noise', label: 'Ruído', group: 'ruído', args: [{ key: 'noise', kind: 'noise' }, N('xz_scale', 1), N('y_scale', 1)], tip: 'Amostra um worldgen/noise. y_scale 0 = ruído 2D.' },
  { type: 'minecraft:shifted_noise', label: 'Ruído deslocado', group: 'ruído', args: [{ key: 'noise', kind: 'noise' }, N('xz_scale', 1), N('y_scale', 1), D('shift_x'), D('shift_y'), D('shift_z')], tip: 'Ruído com coordenadas deslocadas (warp).' },
  { type: 'minecraft:shift_a', label: 'Shift A', group: 'ruído', args: [{ key: 'argument', kind: 'noise' }], tip: 'Deslocamento (x, 0, z)/4.' },
  { type: 'minecraft:shift_b', label: 'Shift B', group: 'ruído', args: [{ key: 'argument', kind: 'noise' }], tip: 'Deslocamento (z, x, 0)/4.' },
  { type: 'minecraft:shift', label: 'Shift', group: 'ruído', args: [{ key: 'argument', kind: 'noise' }], tip: 'Deslocamento (x, y, z)/4.' },
  { type: 'minecraft:old_blended_noise', label: 'Ruído 3D clássico', group: 'ruído', args: [N('xz_scale', 0.25), N('y_scale', 0.125), N('xz_factor', 80), N('y_factor', 160), N('smear_scale_multiplier', 8)], tip: 'Ruído 3D do terreno clássico (base_3d_noise).' },
  { type: 'minecraft:weird_scaled_sampler', label: 'Amostrador escalado', group: 'ruído', args: [D('input'), { key: 'noise', kind: 'noise' }, { key: 'rarity_value_mapper', kind: 'enum', options: ['type_1', 'type_2'] }], tip: 'Usado por cavernas spaghetti.' },
  { type: 'minecraft:end_islands', label: 'Ilhas do End', group: 'especial', args: [], tip: 'Gerador de ilhas do End (sem campos).' },
  { type: 'minecraft:spline', label: 'Spline', group: 'especial', args: [{ key: 'spline', kind: 'spline' }], tip: 'Spline cúbica sobre uma coordenada (editável no JSON).' },
  cache('interpolated', 'Interpolado', 'Interpola entre células (suaviza; necessário para formas 3D eficientes).'),
  cache('flat_cache', 'Cache plano', 'Cache por coluna 4×4.'), cache('cache_2d', 'Cache 2D', 'Cache por coluna.'),
  cache('cache_once', 'Cache único', 'Avalia uma vez por posição.'), cache('cache_all_in_cell', 'Cache da célula', 'Cache de célula.'),
  { type: 'minecraft:blend_alpha', label: 'Blend alpha', group: 'blend', args: [], tip: 'Mistura com chunks antigos (1 em mundos novos).' },
  { type: 'minecraft:blend_offset', label: 'Blend offset', group: 'blend', args: [], tip: 'Mistura com chunks antigos (0 em mundos novos).' },
  { type: 'minecraft:blend_density', label: 'Blend density', group: 'blend', args: [D('argument')], tip: 'Mistura densidade com chunks antigos.' },
  { type: 'minecraft:beardifier', label: 'Beardifier', group: 'especial', args: [], tip: 'Ajuste do terreno ao redor de estruturas.' },
];
const SPEC = new Map(DENSITY_NODE_SPECS.map((s) => [s.type, s]));
const norm = (t: unknown) => (typeof t === 'string' ? (t.includes(':') ? t : `minecraft:${t}`) : '');
export const densitySpec = (type: unknown): DensityNodeSpec | undefined => SPEC.get(norm(type));

export interface DensityNodeView {
  path: JsonPath;
  /** 'constant' (número), 'reference' (ID de density_function), tipo nativo, ou 'unknown'. */
  kind: 'constant' | 'reference' | 'node' | 'unknown';
  type: string;
  label: string;
  known: boolean;
  value?: number | string;
  params: { key: string; kind: DensityArgKind; value: unknown }[];
  children: { key: string; node: DensityNodeView }[];
}

/** Árvore navegável de uma density function (sem copiar nem normalizar o JSON). */
export function inspectDensity(json: DensityJson, path: JsonPath = []): DensityNodeView {
  if (typeof json === 'number') return { path, kind: 'constant', type: 'constant', label: String(json), known: true, value: json, params: [], children: [] };
  if (typeof json === 'string') return { path, kind: 'reference', type: 'reference', label: json, known: true, value: json, params: [], children: [] };
  if (!isObject(json)) return { path, kind: 'unknown', type: '?', label: 'inválido', known: false, params: [], children: [] };
  const spec = densitySpec(json.type);
  if (!spec) return { path, kind: 'unknown', type: String(json.type), label: `${String(json.type)} (preservado)`, known: false, params: [], children: [] };
  const params: DensityNodeView['params'] = [], children: DensityNodeView['children'] = [];
  for (const a of spec.args) {
    if (a.kind === 'density') { if (a.key in json) children.push({ key: a.key, node: inspectDensity(json[a.key], [...path, a.key]) }); }
    else params.push({ key: a.key, kind: a.kind, value: json[a.key] });
  }
  if (spec.type === 'minecraft:constant') return { path, kind: 'node', type: spec.type, label: String(json.argument), known: true, value: json.argument as number, params, children };
  return { path, kind: 'node', type: spec.type, label: spec.label, known: true, params, children };
}

export function getAt(root: unknown, path: JsonPath): unknown {
  let cur: unknown = root;
  for (const k of path) { if (cur === null || typeof cur !== 'object') return undefined; cur = (cur as Record<string | number, unknown>)[k]; }
  return cur;
}

/** Substitui o valor em `path` sem tocar no resto (cópia só ao longo do caminho; ordem de chaves preservada). */
export function setAt<T>(root: T, path: JsonPath, value: unknown): T {
  if (!path.length) return value as T;
  const [k, ...rest] = path;
  if (Array.isArray(root)) { const c = [...root]; c[k as number] = setAt(c[k as number], rest, value); return c as T; }
  const o = (isObject(root) ? root : {}) as Record<string, unknown>;
  if (value === undefined && !rest.length) { const c = { ...o }; delete c[k as string]; return c as T; }
  return { ...o, [k as string]: setAt(o[k as string], rest, value) } as T;
}

/** Nó novo com os valores padrão do spec (filhos = 0). */
export function newDensityNode(type: string): DensityJson {
  const spec = densitySpec(type);
  if (!spec) throw new Error(`Tipo de density function desconhecido: ${type}`);
  if (spec.type === 'minecraft:constant') return 0;
  const o: Record<string, unknown> = { type: spec.type };
  for (const a of spec.args) o[a.key] = a.kind === 'density' ? 0 : a.kind === 'noise' ? 'minecraft:surface' : a.kind === 'enum' ? a.options![0] : a.def ?? 0;
  return o;
}

/** Envolve o nó em `path` com um novo nó (o original vira o primeiro argumento de densidade). */
export function wrapDensity(root: DensityJson, path: JsonPath, type: string): DensityJson {
  const node = newDensityNode(type) as Record<string, unknown>;
  const first = densitySpec(type)?.args.find((a) => a.kind === 'density');
  if (!first) throw new Error(`${type} não recebe density function.`);
  node[first.key] = getAt(root, path);
  return setAt(root, path, node);
}

// ---------------------------------------------------------------- componentes de terreno

const WRAPPERS = new Set(['minecraft:squeeze', 'minecraft:interpolated', 'minecraft:flat_cache', 'minecraft:cache_2d', 'minecraft:cache_once', 'minecraft:cache_all_in_cell', 'minecraft:blend_density']);

export interface DensityComponentView {
  /** Caminho do componente dentro da density function analisada. */
  path: JsonPath;
  index: number;
  /** Como se combina com os demais na raiz da composição. */
  combine: 'union' | 'intersect' | 'add' | 'single';
  kind: 'ground' | 'floating' | 'band' | 'caverns' | 'other';
  label: string;
  /** Faixa vertical inferida dos gradientes (null = sem limite detectado). */
  yMin: number | null;
  yMax: number | null;
  noises: string[];
  /** Folhas numéricas editáveis (caminho absoluto, rótulo legível). */
  params: { path: JsonPath; label: string; value: number }[];
}

/** Caminho do "núcleo" da composição: atravessa squeeze/interpolated/caches e mul/add por constante. */
export function compositionCore(json: DensityJson, path: JsonPath = []): { path: JsonPath; wrappers: string[] } {
  const wrappers: string[] = [];
  let cur = json, p = path;
  for (let guard = 0; guard < 64; guard++) {
    if (!isObject(cur)) break;
    const t = norm(cur.type);
    if (WRAPPERS.has(t) && 'argument' in cur) { wrappers.push(t); cur = cur.argument; p = [...p, 'argument']; continue; }
    if ((t === 'minecraft:mul' || t === 'minecraft:add') && (typeof cur.argument1 === 'number') !== (typeof cur.argument2 === 'number')) {
      const k = typeof cur.argument1 === 'number' ? 'argument2' : 'argument1';
      if (!isObject(cur[k])) break;
      wrappers.push(`${t}(${cur[k === 'argument1' ? 'argument2' : 'argument1']})`); cur = cur[k]; p = [...p, k]; continue;
    }
    break;
  }
  return { path: p, wrappers };
}

function flatten(json: DensityJson, path: JsonPath, op: string): JsonPath[] {
  if (isObject(json) && norm(json.type) === op) return [...flatten(json.argument1, [...path, 'argument1'], op), ...flatten(json.argument2, [...path, 'argument2'], op)];
  return [path];
}

function collect(json: DensityJson, path: JsonPath, out: { grads: { from_y: number; to_y: number; from_value: number; to_value: number; path: JsonPath }[]; nums: { path: JsonPath; label: string; value: number }[]; noises: Set<string> }, ctx = '') {
  if (typeof json === 'number') { out.nums.push({ path, label: ctx || 'constante', value: json }); return; }
  if (typeof json === 'string') { out.noises.add(json); return; }
  if (!isObject(json)) return;
  const t = norm(json.type);
  if (t === 'minecraft:y_clamped_gradient') {
    out.grads.push({ from_y: Number(json.from_y), to_y: Number(json.to_y), from_value: Number(json.from_value), to_value: Number(json.to_value), path });
    for (const k of ['from_y', 'to_y', 'from_value', 'to_value']) if (typeof json[k] === 'number') out.nums.push({ path: [...path, k], label: `gradiente ${k}`, value: json[k] as number });
    return;
  }
  if (t === 'minecraft:noise' || t === 'minecraft:shifted_noise') { out.noises.add(String(json.noise)); for (const k of ['xz_scale', 'y_scale']) if (typeof json[k] === 'number') out.nums.push({ path: [...path, k], label: `${String(json.noise).split(':').pop()} ${k}`, value: json[k] as number }); }
  if (t === 'minecraft:old_blended_noise') for (const k of ['xz_scale', 'y_scale', 'xz_factor', 'y_factor', 'smear_scale_multiplier']) if (typeof json[k] === 'number') out.nums.push({ path: [...path, k], label: `blended ${k}`, value: json[k] as number });
  const spec = densitySpec(t);
  for (const a of spec?.args ?? []) {
    if (a.kind === 'density') {
      const v = json[a.key];
      const label = typeof v === 'number' ? (t === 'minecraft:mul' ? 'fator' : t === 'minecraft:add' ? 'deslocamento' : `${t.split(':')[1]}.${a.key}`) : '';
      collect(v, [...path, a.key], out, label);
    } else if ((a.kind === 'number' || a.kind === 'int') && typeof json[a.key] === 'number' && t !== 'minecraft:noise' && t !== 'minecraft:shifted_noise' && t !== 'minecraft:old_blended_noise') out.nums.push({ path: [...path, a.key], label: `${t.split(':')[1]}.${a.key}`, value: json[a.key] as number });
  }
}

/** Decompõe a density function em componentes de terreno (ramos de max/min/add na raiz), com faixa Y e parâmetros. */
export function densityComponents(json: DensityJson): { core: JsonPath; wrappers: string[]; components: DensityComponentView[] } {
  const { path: core, wrappers } = compositionCore(json);
  const coreJson = getAt(json, core);
  const t = isObject(coreJson) ? norm(coreJson.type) : '';
  const combine = t === 'minecraft:max' ? 'union' : t === 'minecraft:min' ? 'intersect' : t === 'minecraft:add' ? 'add' : 'single';
  const paths = combine === 'single' ? [core] : flatten(coreJson, core, t);
  const components = paths.map((p, index): DensityComponentView => {
    const c = getAt(json, p);
    const acc = { grads: [] as { from_y: number; to_y: number; from_value: number; to_value: number; path: JsonPath }[], nums: [] as { path: JsonPath; label: string; value: number }[], noises: new Set<string>() };
    collect(c, p, acc);
    // Máscara de faixa: gradiente que sobe de 0 e outro que desce a 0 → banda suspensa entre eles.
    const rising = acc.grads.filter((g) => g.from_value === 0 && g.to_value > 0), falling = acc.grads.filter((g) => g.to_value === 0 && g.from_value > 0);
    const declining = acc.grads.filter((g) => g.from_value > g.to_value && g.to_value < 0);
    let kind: DensityComponentView['kind'] = 'other', yMin: number | null = null, yMax: number | null = null;
    if (rising.length && falling.length) { kind = 'floating'; yMin = Math.min(...rising.map((g) => g.from_y)); yMax = Math.max(...falling.map((g) => g.to_y)); }
    else if (declining.length) { kind = 'ground'; yMin = Math.min(...acc.grads.map((g) => Math.min(g.from_y, g.to_y))); yMax = Math.max(...declining.map((g) => g.to_y)); }
    else if (acc.grads.length) { kind = 'band'; yMin = Math.min(...acc.grads.map((g) => g.from_y)); yMax = Math.max(...acc.grads.map((g) => g.to_y)); }
    if (combine === 'intersect' && index > 0 && kind === 'other') kind = 'caverns';
    const label = { ground: 'Terreno de base', floating: 'Faixa flutuante', band: 'Faixa vertical', caverns: 'Escavação', other: 'Componente' }[kind] + (yMin !== null ? ` (Y ${yMin}–${yMax})` : '');
    return { path: p, index, combine, kind, label, yMin, yMax, noises: [...acc.noises].sort(), params: acc.nums };
  });
  return { core, wrappers, components };
}

// ---------------------------------------------------------------- composição modular (componentes gerados)

export const TERRAIN_COMPONENT_KINDS = ['ground', 'floating', 'band', 'mountains', 'valleys', 'overhangs', 'caverns', 'native'] as const;
export type TerrainComponentKind = (typeof TERRAIN_COMPONENT_KINDS)[number];
export const COMBINE_OPS = ['union', 'intersect', 'subtract', 'blend', 'add'] as const;
export type CombineOp = (typeof COMBINE_OPS)[number];

/** Componente de terreno composto. Parâmetros independentes por componente; `native` leva o JSON verbatim. */
export interface TerrainComponent {
  id: string;
  name?: string;
  enabled: boolean;
  kind: TerrainComponentKind;
  combine: CombineOp;
  /** Peso da mistura (só `blend`), 0..1. */
  weight?: number;
  /** Altitude: centro/superfície (ground, mountains, valleys, overhangs) ou faixa (floating, band, caverns). */
  baseY: number;
  yMin: number;
  yMax: number;
  /** Transição da máscara vertical (blocos). */
  falloff: number;
  /** Escala horizontal (tamanho típico das formas, blocos) e vertical (multiplica a escala Y do ruído). */
  scale: number;
  verticalScale: number;
  /** Amplitude (blocos de relevo) ou intensidade do ruído 3D. */
  amplitude: number;
  /** Densidade/limiar: maior = mais sólido (floating/band/caverns: mais terra / menos vazio). */
  density: number;
  /** Frequência: oitavas do ruído (1..6). */
  frequency: number;
  /** Ruído existente (ID); '' = ruído próprio `<dim>_c_<id>` gerado. */
  noise: string;
  /** Só `native`: density function verbatim. */
  json?: unknown;
}

export const COMPONENT_DEFAULTS: Record<TerrainComponentKind, Omit<TerrainComponent, 'id' | 'kind' | 'enabled'>> = {
  ground: { combine: 'union', baseY: 64, yMin: -64, yMax: 320, falloff: 24, scale: 256, verticalScale: 1, amplitude: 24, density: 0, frequency: 3, noise: '' },
  floating: { combine: 'union', baseY: 190, yMin: 148, yMax: 236, falloff: 24, scale: 96, verticalScale: 1, amplitude: 1, density: -0.1, frequency: 3, noise: '' },
  band: { combine: 'union', baseY: 120, yMin: 100, yMax: 140, falloff: 8, scale: 128, verticalScale: 0.5, amplitude: 1, density: 0.3, frequency: 2, noise: '' },
  mountains: { combine: 'union', baseY: 90, yMin: -64, yMax: 320, falloff: 32, scale: 512, verticalScale: 1, amplitude: 96, density: 0, frequency: 4, noise: '' },
  valleys: { combine: 'intersect', baseY: 64, yMin: -64, yMax: 320, falloff: 16, scale: 384, verticalScale: 1, amplitude: 40, density: 0.15, frequency: 2, noise: '' },
  overhangs: { combine: 'union', baseY: 80, yMin: 40, yMax: 140, falloff: 24, scale: 64, verticalScale: 2, amplitude: 1.2, density: 0, frequency: 3, noise: '' },
  caverns: { combine: 'intersect', baseY: 20, yMin: -48, yMax: 48, falloff: 12, scale: 96, verticalScale: 1.5, amplitude: 1, density: 0.25, frequency: 2, noise: '' },
  native: { combine: 'union', baseY: 0, yMin: 0, yMax: 0, falloff: 0, scale: 1, verticalScale: 1, amplitude: 1, density: 0, frequency: 1, noise: '', json: 0 },
};
export const COMPONENT_LABELS: Record<TerrainComponentKind, string> = {
  ground: 'Solo convencional', floating: 'Ilhas flutuantes / terreno suspenso', band: 'Faixa vertical de terreno', mountains: 'Montanhas (cristas)',
  valleys: 'Vales (escavação 2D)', overhangs: 'Saliências 3D / falésias', caverns: 'Cavernas de densidade', native: 'Density function nativa',
};

export function newComponent(kind: TerrainComponentKind, existing: readonly { id: string }[] = []): TerrainComponent {
  let n = existing.length + 1;
  while (existing.some((c) => c.id === `${kind}_${n}`)) n++;
  return { id: `${kind}_${n}`, kind, enabled: true, ...structuredClone(COMPONENT_DEFAULTS[kind]) };
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const grad = (fromY: number, toY: number, fromV: number, toV: number) => ({ type: 'minecraft:y_clamped_gradient', from_y: Math.round(fromY), to_y: Math.round(toY), from_value: r6(fromV), to_value: r6(toV) });
const add = (a: unknown, b: unknown) => ({ type: 'minecraft:add', argument1: a, argument2: b });
const mul = (a: unknown, b: unknown) => ({ type: 'minecraft:mul', argument1: a, argument2: b });
/** Máscara 0..1: sobe em [yMin, yMin+f], 1 no meio, desce em [yMax-f, yMax]. */
export function verticalMask(yMin: number, yMax: number, falloff: number): unknown {
  const f = Math.max(1, Math.min(falloff, (yMax - yMin) / 2));
  return mul(grad(yMin, yMin + f, 0, 1), grad(yMax - f, yMax, 1, 0));
}
/** Primeira oitava a partir da escala horizontal (mesma regra das camadas: firstOctave = -log2(escala)). */
export const octaveForScale = (scale: number) => -Math.max(1, Math.round(Math.log2(Math.max(2, scale))));

export interface CompiledComponent { density: unknown; noises: Record<string, unknown> }

/** Density function nativa de um componente (+ ruídos próprios). `noiseName` = ID do ruído próprio. */
export function compileComponent(c: TerrainComponent, noiseName: string): CompiledComponent {
  if (c.kind === 'native') return { density: structuredClone(c.json ?? 0), noises: {} };
  const own = !c.noise;
  const noiseId = c.noise || noiseName;
  const oct = Math.max(1, Math.min(6, Math.round(c.frequency)));
  const noises: Record<string, unknown> = own ? { [noiseName]: { firstOctave: octaveForScale(c.scale) + 2, amplitudes: Array.from({ length: oct }, (_, i) => r6(1 / 2 ** i)) } } : {};
  // A escala vem do firstOctave do ruído próprio; ruído reutilizado usa xz_scale = 64/scale como as camadas.
  const xz = own ? 1 : r6(64 / c.scale);
  const n3 = { type: 'minecraft:noise', noise: noiseId, xz_scale: xz, y_scale: r6(xz * c.verticalScale) };
  const n2 = { type: 'minecraft:cache_2d', argument: { type: 'minecraft:noise', noise: noiseId, xz_scale: xz, y_scale: 0 } };
  const f = Math.max(1, c.falloff);
  // (H(x,z) - y)/f: positivo abaixo da superfície H.
  const heightField = (h: unknown) => add(grad(c.yMin, c.yMax, (c.baseY - c.yMin) / f, (c.baseY - c.yMax) / f), h === 0 ? 0 : mul(h, r6(c.amplitude / f)));
  const banded = (inner: unknown, outside: number) => outside === -1
    ? add(mul(add(inner, 1), verticalMask(c.yMin, c.yMax, f)), -1)
    : add(mul(add(inner, -1), verticalMask(c.yMin, c.yMax, f)), 1);
  let density: unknown;
  switch (c.kind) {
    case 'ground': density = heightField(n2); break;
    case 'mountains': density = heightField(add(mul({ type: 'minecraft:abs', argument: n2 }, -2), 1)); break;
    case 'valleys': density = add(heightField(0), mul(add({ type: 'minecraft:abs', argument: n2 }, -r6(c.density)), r6(c.amplitude / f))); break;
    case 'overhangs': density = banded(add(heightField(0), mul(n3, r6(c.amplitude))), -1); break;
    case 'floating': density = banded(add(mul(n3, r6(c.amplitude)), r6(c.density)), -1); break;
    case 'band': density = banded(add(mul(n3, r6(c.amplitude)), r6(c.density)), -1); break;
    case 'caverns': density = banded(add({ type: 'minecraft:abs', argument: mul(n3, r6(c.amplitude)) }, r6(c.density - 0.5)), 1); break;
  }
  return { density, noises };
}

/** Combina `base` com `comp` segundo a operação (min/max/add nativos; sem tipos novos). */
export function combineDensity(base: unknown, comp: unknown, op: CombineOp, weight = 0.5): unknown {
  switch (op) {
    case 'union': return { type: 'minecraft:max', argument1: base, argument2: comp };
    case 'intersect': return { type: 'minecraft:min', argument1: base, argument2: comp };
    case 'subtract': return { type: 'minecraft:min', argument1: base, argument2: mul(comp, -1) };
    case 'add': return add(base, comp);
    case 'blend': { const w = Math.max(0, Math.min(1, weight)); return add(mul(base, r6(1 - w)), mul(comp, r6(w))); }
  }
}

/** Aplica os componentes ativos, em ordem, sobre a density function base. Lista vazia = base intacta. */
export function composeComponents(base: unknown, components: readonly TerrainComponent[], noisePrefix: string): CompiledComponent {
  let density = base; const noises: Record<string, unknown> = {};
  for (const c of components) {
    if (!c.enabled) continue;
    const r = compileComponent(c, `${noisePrefix}_c_${c.id}`);
    Object.assign(noises, r.noises);
    density = combineDensity(density, r.density, c.combine, c.weight);
  }
  return { density, noises };
}

/** Insere um componente no núcleo de uma density function existente, mantendo os wrappers (squeeze/interpolated/…). */
export function insertComponent(finalDensity: unknown, component: unknown, op: CombineOp, weight?: number): unknown {
  const { path } = compositionCore(finalDensity);
  return setAt(finalDensity, path, combineDensity(getAt(finalDensity, path), component, op, weight));
}

/** Remove o componente em `path` (ramo de max/min/add): o nó combinador é substituído pelo outro ramo. */
export function removeComponent(finalDensity: unknown, path: JsonPath): unknown {
  if (!path.length) throw new Error('Não é possível remover a raiz.');
  const parentPath = path.slice(0, -1), key = path[path.length - 1];
  const parent = getAt(finalDensity, parentPath);
  if (!isObject(parent) || !['minecraft:max', 'minecraft:min', 'minecraft:add'].includes(norm(parent.type)) || (key !== 'argument1' && key !== 'argument2')) throw new Error('Componente não está num combinador max/min/add.');
  return setAt(finalDensity, parentPath, parent[key === 'argument1' ? 'argument2' : 'argument1']);
}

// ---------------------------------------------------------------- avaliação APROXIMADA (preview)

class Perlin3 {
  private readonly p = new Uint8Array(512);
  constructor(seed: number) {
    let a = seed >>> 0;
    const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const perm = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
  }
  private static g(h: number, x: number, y: number, z: number) { const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z; return ((h & 1) ? -u : u) + ((h & 2) ? -v : v); }
  sample(x: number, y: number, z: number): number {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10), u = f(x), v = f(y), w = f(z), p = this.p, G = Perlin3.g;
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    const l = (a: number, b: number, t: number) => a + t * (b - a);
    return l(l(l(G(p[AA] & 15, x, y, z), G(p[BA] & 15, x - 1, y, z), u), l(G(p[AB] & 15, x, y - 1, z), G(p[BB] & 15, x - 1, y - 1, z), u), v),
      l(l(G(p[AA + 1] & 15, x, y, z - 1), G(p[BA + 1] & 15, x - 1, y, z - 1), u), l(G(p[AB + 1] & 15, x, y - 1, z - 1), G(p[BB + 1] & 15, x - 1, y - 1, z - 1), u), v), w);
  }
}
const hash = (s: string) => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; };

export interface NoiseDef { firstOctave: number; amplitudes: number[] }
/** Ruído com a estrutura do NormalNoise (oitavas a partir de firstOctave), Perlin próprio: forma ≠ nativa. */
class ApproxNoise {
  private readonly oct: { p: Perlin3; f: number; a: number }[] = [];
  private readonly vf: number;
  constructor(seed: string, def: NoiseDef) {
    const n = def.amplitudes.length;
    let vf = 2 ** (n - 1) / (2 ** n - 1);
    def.amplitudes.forEach((amp, i) => { if (amp !== 0) this.oct.push({ p: new Perlin3(hash(`${seed}#${i}`)), f: 2 ** (def.firstOctave + i), a: amp * vf }); vf /= 2; });
    const first = def.amplitudes.findIndex((x) => x !== 0); let last = n - 1; while (last > 0 && def.amplitudes[last] === 0) last--;
    this.vf = (1 / 6) / (0.1 * (1 + 1 / (last - Math.max(0, first) + 1)));
  }
  sample(x: number, y: number, z: number): number {
    let s = 0;
    for (const o of this.oct) s += o.a * (o.p.sample(x * o.f, y * o.f, z * o.f) + o.p.sample(x * o.f * 1.0181 + 37, y * o.f * 1.0181 + 11, z * o.f * 1.0181 + 73));
    return s * this.vf;
  }
}

/** Parâmetros de ruídos vanilla mais usados (worldgen/noise do 1.21.1) para o preview quando o projeto não os define. */
export const VANILLA_NOISES: Record<string, NoiseDef> = {
  'minecraft:surface': { firstOctave: -6, amplitudes: [1, 1, 1] },
  'minecraft:surface_secondary': { firstOctave: -6, amplitudes: [1, 1, 0, 1] },
  'minecraft:cave_cheese': { firstOctave: -8, amplitudes: [0.5, 1, 2, 1, 2, 1, 0, 2, 0] },
  'minecraft:continentalness': { firstOctave: -9, amplitudes: [1, 1, 2, 2, 2, 1, 1, 1, 1] },
  'minecraft:erosion': { firstOctave: -9, amplitudes: [1, 1, 0, 1, 1] },
  'minecraft:ridge': { firstOctave: -7, amplitudes: [1, 2, 1, 0, 0, 0] },
  'minecraft:jagged': { firstOctave: -16, amplitudes: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
  'minecraft:temperature': { firstOctave: -10, amplitudes: [1.5, 0, 1, 0, 0, 0] },
  'minecraft:vegetation': { firstOctave: -8, amplitudes: [1, 1, 0, 0, 0, 0] },
};
/** Density functions vanilla referenciadas por ID, reescritas como nós equivalentes para o preview. */
export const VANILLA_DENSITY_APPROX: Record<string, unknown> = {
  'minecraft:overworld/base_3d_noise': { type: 'minecraft:old_blended_noise', xz_scale: 0.25, y_scale: 0.125, xz_factor: 80, y_factor: 160, smear_scale_multiplier: 8 },
  'minecraft:end/base_3d_noise': { type: 'minecraft:old_blended_noise', xz_scale: 0.25, y_scale: 0.25, xz_factor: 80, y_factor: 160, smear_scale_multiplier: 4 },
  'minecraft:nether/base_3d_noise': { type: 'minecraft:old_blended_noise', xz_scale: 0.25, y_scale: 0.375, xz_factor: 80, y_factor: 60, smear_scale_multiplier: 8 },
  'minecraft:zero': 0, 'minecraft:y': { type: 'minecraft:y_clamped_gradient', from_y: -4064, to_y: 4062, from_value: -4064, to_value: 4062 },
};

export interface DensityEnv {
  seed: string;
  /** density_function por ID (recursos do projeto). */
  functions?: (id: string) => unknown;
  /** worldgen/noise por ID (recursos do projeto). */
  noises?: (id: string) => NoiseDef | undefined;
}

/** Avaliador aproximado (determinístico por seed). Aritmética, gradientes, clamp, range_choice e splines são exatos;
 * ruídos usam Perlin próprio; refs desconhecidas valem 0 e são listadas em `approximations`. */
export class DensityEvaluator {
  readonly approximations = new Set<string>();
  private readonly noiseCache = new Map<string, ApproxNoise>();
  private readonly fnCache = new Map<string, unknown>();
  constructor(private readonly env: DensityEnv) {}
  private noise(id: string, internal?: NoiseDef): ApproxNoise {
    let n = this.noiseCache.get(id);
    if (!n) {
      let external: NoiseDef | undefined;
      try { external = internal ? undefined : this.env.noises?.(id); } catch { external = undefined; }
      const def = internal ?? external ?? VANILLA_NOISES[norm(id)];
      if (!def) this.approximations.add(`ruído ${id} sem definição (padrão)`);
      n = new ApproxNoise(`${this.env.seed}:${id}`, def ?? { firstOctave: -7, amplitudes: [1, 1] });
      this.noiseCache.set(id, n);
    }
    return n;
  }
  private ref(id: string): unknown {
    if (this.fnCache.has(id)) return this.fnCache.get(id);
    let f: unknown; try { f = this.env.functions?.(id); } catch { f = undefined; }
    if (f === undefined) { f = VANILLA_DENSITY_APPROX[norm(id)]; if (f === undefined) { this.approximations.add(`density_function ${id} externa (0)`); f = 0; } else if (typeof f === 'object') this.approximations.add(`${id} ≈ ruído 3D aproximado`); }
    this.fnCache.set(id, f);
    return f;
  }
  eval(json: unknown, x: number, y: number, z: number, depth = 0): number {
    if (typeof json === 'number') return json;
    if (depth > 256) return 0;
    if (typeof json === 'string') return this.eval(this.ref(json), x, y, z, depth + 1);
    if (!isObject(json)) return 0;
    const t = norm(json.type), e = (k: string) => this.eval(json[k], x, y, z, depth + 1);
    switch (t) {
      case 'minecraft:constant': return Number(json.argument);
      case 'minecraft:add': return e('argument1') + e('argument2');
      case 'minecraft:mul': { const a = e('argument1'); return a === 0 ? 0 : a * e('argument2'); }
      case 'minecraft:min': return Math.min(e('argument1'), e('argument2'));
      case 'minecraft:max': return Math.max(e('argument1'), e('argument2'));
      case 'minecraft:abs': return Math.abs(e('argument'));
      case 'minecraft:square': { const a = e('argument'); return a * a; }
      case 'minecraft:cube': { const a = e('argument'); return a * a * a; }
      case 'minecraft:half_negative': { const a = e('argument'); return a < 0 ? a / 2 : a; }
      case 'minecraft:quarter_negative': { const a = e('argument'); return a < 0 ? a / 4 : a; }
      case 'minecraft:squeeze': { const a = Math.max(-1, Math.min(1, e('argument'))); return a / 2 - (a * a * a) / 24; }
      case 'minecraft:clamp': return Math.max(Number(json.min), Math.min(Number(json.max), e('input')));
      case 'minecraft:y_clamped_gradient': { const fy = Number(json.from_y), ty = Number(json.to_y), fv = Number(json.from_value), tv = Number(json.to_value); if (y <= fy) return fv; if (y >= ty) return tv; return fv + ((y - fy) / (ty - fy)) * (tv - fv); }
      case 'minecraft:range_choice': { const i = e('input'); return i >= Number(json.min_inclusive) && i < Number(json.max_exclusive) ? e('when_in_range') : e('when_out_of_range'); }
      case 'minecraft:interpolated': case 'minecraft:flat_cache': case 'minecraft:cache_2d': case 'minecraft:cache_once': case 'minecraft:cache_all_in_cell': case 'minecraft:blend_density': return e('argument');
      case 'minecraft:blend_alpha': return 1;
      case 'minecraft:blend_offset': case 'minecraft:beardifier': return 0;
      case 'minecraft:noise': case 'minecraft:shifted_noise': { const xz = Number(json.xz_scale ?? 1), ys = Number(json.y_scale ?? 1); return this.noise(String(json.noise)).sample(x * xz, y * ys, z * xz); }
      case 'minecraft:shift_a': case 'minecraft:shift_b': case 'minecraft:shift': return this.noise(String(json.argument)).sample(x / 4, t === 'minecraft:shift' ? y / 4 : 0, z / 4) * 4;
      case 'minecraft:old_blended_noise': {
        this.approximations.add('old_blended_noise ≈ Perlin 3D');
        const n = this.noise(`#blended/${json.xz_factor}/${json.y_factor}`, { firstOctave: -7, amplitudes: [1, 1] });
        // Período ~ fator/escala do vanilla; desvio-padrão calibrado ≈ 0.33 (valores raramente além de ±1; distribuição, não forma).
        const fx = Number(json.xz_scale ?? 0.25) / Number(json.xz_factor ?? 80) * 1.4, fy = Number(json.y_scale ?? 0.125) / Number(json.y_factor ?? 160) * 2.8;
        return n.sample(x * fx * 64, y * fy * 64, z * fx * 64) * 1.4;
      }
      case 'minecraft:weird_scaled_sampler': { this.approximations.add('weird_scaled_sampler ≈ ruído'); return Math.abs(this.noise(String(json.noise)).sample(x, y, z)) * 2; }
      case 'minecraft:end_islands': { this.approximations.add('end_islands ≈ ilha central'); const d = Math.sqrt(x * x + z * z) / 8; return Math.max(-0.84375, Math.min(0.5625, (100 - d * 8) / 128)) ; }
      case 'minecraft:spline': return this.spline(json.spline, x, y, z, depth + 1);
      default: this.approximations.add(`${t} não avaliado (0)`); return 0;
    }
  }
  private spline(s: unknown, x: number, y: number, z: number, depth: number): number {
    if (typeof s === 'number') return s;
    if (!isObject(s) || !Array.isArray(s.points) || !s.points.length) return 0;
    const c = this.eval(s.coordinate, x, y, z, depth);
    const pts = s.points as { location: number; value: unknown; derivative: number }[];
    const val = (i: number) => this.spline(pts[i].value, x, y, z, depth + 1);
    if (c <= pts[0].location) return val(0) + (pts[0].derivative ?? 0) * (c - pts[0].location);
    const last = pts.length - 1;
    if (c >= pts[last].location) return val(last) + (pts[last].derivative ?? 0) * (c - pts[last].location);
    let i = 0; while (i < last - 1 && c >= pts[i + 1].location) i++;
    const x0 = pts[i].location, x1 = pts[i + 1].location, v0 = val(i), v1 = val(i + 1), t = (c - x0) / (x1 - x0);
    const a = pts[i].derivative * (x1 - x0) - (v1 - v0), b = -pts[i + 1].derivative * (x1 - x0) + (v1 - v0);
    return v0 + t * (v1 - v0) + t * (1 - t) * (a * (1 - t) + b * t);
  }
}

export interface DensitySection {
  x0: number; z: number; step: number; yStep: number; minY: number; cols: number; rows: number;
  /** densidade por célula (linha 0 = minY), cols × rows. */
  values: Float32Array;
  /** fração sólida por linha (distribuição de altitude). */
  solidByRow: Float32Array;
  /** topo sólido por coluna (null = coluna vazia). */
  tops: (number | null)[];
  approximations: string[];
}

/** Corte vertical APROXIMADO de uma final_density (qualquer dimensão: importada ou gerada). */
export function densitySection(finalDensity: unknown, env: DensityEnv, o: { z: number; x0: number; cols: number; step: number; minY: number; height: number; yStep: number }): DensitySection {
  const ev = new DensityEvaluator(env);
  const rows = Math.max(1, Math.floor(o.height / o.yStep));
  const values = new Float32Array(o.cols * rows), solidByRow = new Float32Array(rows), tops: (number | null)[] = [];
  for (let c = 0; c < o.cols; c++) {
    const x = o.x0 + c * o.step; let top: number | null = null;
    for (let r = 0; r < rows; r++) {
      const y = o.minY + r * o.yStep, v = ev.eval(finalDensity, x, y, o.z);
      values[c * rows + r] = v;
      if (v > 0) { solidByRow[r]++; top = y; }
    }
    tops.push(top);
  }
  for (let r = 0; r < rows; r++) solidByRow[r] /= o.cols;
  return { x0: o.x0, z: o.z, step: o.step, yStep: o.yStep, minY: o.minY, cols: o.cols, rows, values, solidByRow, tops, approximations: [...ev.approximations].sort() };
}

/** Faixas sólidas (Y) de uma coluna: base para validar terreno combinado (solo + ilhas). */
export function solidRuns(finalDensity: unknown, env: DensityEnv, x: number, z: number, minY: number, height: number, yStep = 2): [number, number][] {
  const ev = new DensityEvaluator(env); const runs: [number, number][] = []; let start: number | null = null;
  for (let y = minY; y < minY + height; y += yStep) {
    const solid = ev.eval(finalDensity, x, y, z) > 0;
    if (solid && start === null) start = y;
    if (!solid && start !== null) { runs.push([start, y - yStep]); start = null; }
  }
  if (start !== null) runs.push([start, minY + height - yStep]);
  return runs;
}
