import { Fbm2D } from './noise';

/**
 * Modular Terrain (0.8.3): modificadores de relevo opcionais e ordenáveis, só com density functions nativas do 1.21.1.
 * Cada modificador gera um deslocamento de altura h(x,z) em blocos (2D, cache_2d). Somar h à densidade 2D
 * (gradiente de -1/bloco) eleva/abaixa a superfície em h blocos. A soma acumulada é encadeada por arquivos
 * `worldgen/density_function/<dim>/relief_<id>` (referências por ID, sem duplicar a árvore):
 *   total_i = total_{i-1} + máscara_i · (op(total_{i-1}, h_i) − total_{i-1})   (op add: = h_i; max/min: max(0|…))
 * Máscaras (0..1, transição gradual por clamp): região (terra/oceano pela continentalidade do preset) × cobertura
 * (ruído de baixa frequência, fração `frequency`). Ilhas flutuantes não usam modificadores (densidade 3D).
 */
export const RELIEF_KINDS = ['hills', 'ridges', 'valleys', 'plateaus', 'cracks', 'detail'] as const;
export type ReliefKind = (typeof RELIEF_KINDS)[number];
export const RELIEF_OPS = ['add', 'max', 'min'] as const;
export type ReliefOp = (typeof RELIEF_OPS)[number];
export const RELIEF_REGIONS = ['all', 'land', 'ocean'] as const;
export type ReliefRegion = (typeof RELIEF_REGIONS)[number];
export const RELIEF_LABELS: Record<ReliefKind, string> = { hills: 'Colinas', ridges: 'Montanhas/cristas', valleys: 'Vales', plateaus: 'Planaltos', cracks: 'Fissuras superficiais', detail: 'Irregularidades' };
export const RELIEF_MAX = 16;

export interface ReliefModifier {
  /** ID estável (a-z 0-9 _), nomeia ruídos e density functions. */
  id: string;
  enabled: boolean;
  kind: ReliefKind;
  /** Combinação com o acumulado: add = soma; max = eleva até a forma; min = corta até a forma. */
  op: ReliefOp;
  /** Deslocamento vertical máximo em blocos. */
  amplitude: number;
  /** Tamanho horizontal típico das formas em blocos (xz_scale = 64/escala). */
  scale: number;
  /** Fração do mundo coberta (máscara regional de ruído), (0, 1]. */
  frequency: number;
  /** Forma, 0..1: colinas/irregularidades = rugosidade (2ª oitava); cristas/vales/fissuras = estreiteza; planaltos = inclinação das bordas. */
  intensity: number;
  /** Máscara por continentalidade (só presets com oceano). */
  region: ReliefRegion;
  /** Largura das transições das máscaras em unidades de ruído (maior = mais gradual). */
  blend: number;
}

export const RELIEF_DEFAULTS: Record<ReliefKind, Omit<ReliefModifier, 'id' | 'enabled' | 'kind'>> = {
  hills: { op: 'add', amplitude: 12, scale: 160, frequency: 1, intensity: 0.5, region: 'land', blend: 0.15 },
  ridges: { op: 'add', amplitude: 64, scale: 512, frequency: 0.5, intensity: 0.4, region: 'land', blend: 0.2 },
  valleys: { op: 'add', amplitude: 18, scale: 384, frequency: 1, intensity: 0.5, region: 'land', blend: 0.15 },
  plateaus: { op: 'max', amplitude: 28, scale: 320, frequency: 0.6, intensity: 0.6, region: 'land', blend: 0.2 },
  cracks: { op: 'add', amplitude: 10, scale: 96, frequency: 0.4, intensity: 0.5, region: 'land', blend: 0.1 },
  detail: { op: 'add', amplitude: 3, scale: 24, frequency: 1, intensity: 0.7, region: 'all', blend: 0.1 },
};

export function newReliefModifier(kind: ReliefKind, taken: readonly { id: string }[]): ReliefModifier {
  let n = 1; while (taken.some((m) => m.id === `${kind}${n}`)) n++;
  return { id: `${kind}${n}`, enabled: true, kind, ...RELIEF_DEFAULTS[kind] };
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const add = (a: unknown, b: unknown) => ({ type: 'minecraft:add', argument1: a, argument2: b });
const mul = (a: unknown, b: unknown) => ({ type: 'minecraft:mul', argument1: a, argument2: b });
const abs = (a: unknown) => ({ type: 'minecraft:abs', argument: a });
const clamp01 = (a: unknown) => ({ type: 'minecraft:clamp', input: a, min: 0, max: 1 });
const cache2d = (a: unknown) => ({ type: 'minecraft:cache_2d', argument: a });

/** Fator de forma k por tipo (mesma fórmula no preview). */
const sharp = (m: ReliefModifier) => m.kind === 'ridges' ? 1.5 + 3 * m.intensity : m.kind === 'valleys' ? 2 + 6 * m.intensity : m.kind === 'cracks' ? 12 + 36 * m.intensity : m.kind === 'plateaus' ? 2 + 18 * m.intensity : 1;
const roughKinds = (k: ReliefKind) => k === 'hills' || k === 'detail';
export const reliefNoiseName = (path: string, m: ReliefModifier, part: '' | 'm') => `${path}_relief_${m.id}${part ? `_${part}` : ''}`;
export const reliefFunctionPath = (path: string, m: ReliefModifier) => `${path}/relief_${m.id}`;
function noiseDef(m: ReliefModifier) {
  const i = r6(m.intensity);
  return { firstOctave: -6, amplitudes: m.kind === 'detail' ? [1, i, i, r6(i / 2)] : roughKinds(m.kind) ? [1, i, r6(i / 2)] : [1, 0.5, 0.25] };
}
const maskScale = (m: ReliefModifier) => Math.max(256, m.scale * 4);

/** h(x,z) em blocos a partir do valor de ruído n (mesma fórmula do JSON). */
function shapeOf(m: ReliefModifier, n: number): number {
  const k = sharp(m), c = (v: number) => Math.min(1, Math.max(0, v));
  switch (m.kind) {
    case 'hills': case 'detail': return m.amplitude * n;
    case 'ridges': return m.amplitude * c(1 - k * Math.abs(n));
    case 'plateaus': return m.amplitude * c(k * (n - 0.1));
    default: return -m.amplitude * c(1 - k * Math.abs(n));
  }
}
function shapeJson(m: ReliefModifier, n: unknown): unknown {
  const k = r6(sharp(m));
  switch (m.kind) {
    case 'hills': case 'detail': return mul(n, r6(m.amplitude));
    case 'ridges': return mul(clamp01(add(mul(abs(n), -k), 1)), r6(m.amplitude));
    case 'plateaus': return mul(clamp01(add(mul(n, k), r6(-0.1 * k))), r6(m.amplitude));
    default: return mul(clamp01(add(mul(abs(n), -k), 1)), r6(-m.amplitude));
  }
}

export interface ReliefContext {
  ns: string; path: string;
  /** Ruído-base de continentalidade do preset (s) e limiar; null = sem zonas (máscara de região ignorada). */
  continents: unknown | null; threshold: number;
}
/**
 * Encadeia os modificadores ativos. Retorna a referência final (ID da density function) ou null se não há modificadores,
 * os arquivos de density function (caminho relativo → JSON) e os ruídos (nome → definição).
 */
export function reliefDensity(ctx: ReliefContext, mods: readonly ReliefModifier[]): { ref: string | null; functions: Record<string, unknown>; noises: Record<string, unknown> } {
  const functions: Record<string, unknown> = {}, noises: Record<string, unknown> = {};
  let total: unknown = 0, ref: string | null = null;
  for (const m of mods) {
    if (!m.enabled) continue;
    const xz = r6(64 / m.scale);
    const n = cache2d({ type: 'minecraft:noise', noise: `${ctx.ns}:${reliefNoiseName(ctx.path, m, '')}`, xz_scale: xz, y_scale: 0 });
    noises[reliefNoiseName(ctx.path, m, '')] = noiseDef(m);
    const h = shapeJson(m, n);
    const masks: unknown[] = [];
    const b = r6(1 / Math.max(0.01, m.blend));
    if (m.region !== 'all' && ctx.continents !== null) {
      const sign = m.region === 'land' ? 1 : -1;
      masks.push(clamp01(mul(add(ctx.continents, r6(-ctx.threshold)), r6(sign * b))));
    }
    if (m.frequency < 1) {
      noises[reliefNoiseName(ctx.path, m, 'm')] = { firstOctave: -6, amplitudes: [1] };
      const mn = { type: 'minecraft:noise', noise: `${ctx.ns}:${reliefNoiseName(ctx.path, m, 'm')}`, xz_scale: r6(64 / maskScale(m)), y_scale: 0 };
      masks.push(clamp01(mul(add(mn, r6(-(1 - 2 * m.frequency))), b)));
    }
    const delta = m.op === 'add' ? h : m.op === 'max' ? { type: 'minecraft:max', argument1: add(h, mul(total, -1)), argument2: 0 } : { type: 'minecraft:min', argument1: add(h, mul(total, -1)), argument2: 0 };
    const masked = masks.reduce((a, k) => mul(a, k), delta);
    const fp = reliefFunctionPath(ctx.path, m);
    functions[fp] = cache2d(total === 0 ? masked : add(total, masked));
    ref = `${ctx.ns}:${fp}`;
    total = ref;
  }
  return { ref, functions, noises };
}

/** Modelo TS (preview APROXIMADO: ruído próprio ≠ NormalNoise nativo, mesmas fórmulas). */
export class ReliefApprox {
  private items: { m: ReliefModifier; n: Fbm2D; k: Fbm2D | null }[];
  constructor(seed: string, mods: readonly ReliefModifier[], private zones: { threshold: number } | null) {
    this.items = mods.filter((m) => m.enabled).map((m) => ({ m, n: new Fbm2D(`${seed}#relief_${m.id}`, noiseDef(m).amplitudes), k: m.frequency < 1 ? new Fbm2D(`${seed}#relief_${m.id}_m`, [1]) : null }));
  }
  get empty() { return this.items.length === 0; }
  /** Deslocamento total em blocos no ponto; s = ruído-base de continentalidade. */
  offset(x: number, z: number, s: number): number {
    let total = 0;
    for (const { m, n, k } of this.items) {
      const h = shapeOf(m, n.sample(x, z, 1 / m.scale)), b = 1 / Math.max(0.01, m.blend);
      let mask = 1;
      if (m.region !== 'all' && this.zones) mask *= Math.min(1, Math.max(0, (s - this.zones.threshold) * (m.region === 'land' ? b : -b)));
      if (k) mask *= Math.min(1, Math.max(0, (k.sample(x, z, 1 / maskScale(m)) - (1 - 2 * m.frequency)) * b));
      const d = m.op === 'add' ? h : m.op === 'max' ? Math.max(h - total, 0) : Math.min(h - total, 0);
      total += mask * d;
    }
    return total;
  }
}

export function validateRelief(mods: readonly ReliefModifier[], hasZones: boolean): string[] {
  const out: string[] = [], ids = new Set<string>();
  if (mods.length > RELIEF_MAX) out.push(`Relevo: no máximo ${RELIEF_MAX} modificadores.`);
  mods.forEach((m, i) => {
    const at = `Relevo ${i + 1} (${m.id})`;
    if (!/^[a-z0-9_]{1,32}$/.test(m.id) || ids.has(m.id)) out.push(`${at}: ID inválido ou repetido`);
    ids.add(m.id);
    if (!(RELIEF_KINDS as readonly string[]).includes(m.kind)) out.push(`${at}: tipo inválido`);
    if (!(RELIEF_OPS as readonly string[]).includes(m.op)) out.push(`${at}: operação inválida`);
    if (!(m.amplitude >= 0 && m.amplitude <= 256)) out.push(`${at}: amplitude 0..256`);
    if (!(m.scale >= 8 && m.scale <= 8192)) out.push(`${at}: escala 8..8192`);
    if (!(m.frequency > 0 && m.frequency <= 1)) out.push(`${at}: frequência (0, 1]`);
    if (!(m.intensity >= 0 && m.intensity <= 1)) out.push(`${at}: intensidade 0..1`);
    if (!(m.blend >= 0.01 && m.blend <= 2)) out.push(`${at}: transição 0.01..2`);
    if (!(RELIEF_REGIONS as readonly string[]).includes(m.region) || (m.region !== 'all' && !hasZones)) out.push(`${at}: máscara de região indisponível neste preset (use "all")`);
  });
  return out;
}
