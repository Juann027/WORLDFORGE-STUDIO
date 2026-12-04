import { Fbm2D } from './noise';

/**
 * Advanced Climate (0.8.3): parâmetros CLIMÁTICOS do multi_noise (não é erosão física nem simulação hidráulica).
 * Ligado: router temperature/vegetation/erosion/ridges = cache_2d(ruído próprio, escala independente)·amplitude + deslocamento;
 * continents = ruído-base do relevo (zonas seguem o terreno); depth = densidade/128 (exceto flutuantes).
 * Biomas extras com `intervals` viram entradas explícitas do multi_noise; as demais entradas recebem offset
 * EXPLICIT_PRIORITY (o multi_noise soma offset² à distância), então o intervalo explícito vence dentro da sua caixa.
 * Desligado: saída legada byte a byte.
 */
export const CLIMATE_NOISE_AXES = ['temperature', 'humidity', 'erosion', 'weirdness'] as const;
export type ClimateNoiseAxis = (typeof CLIMATE_NOISE_AXES)[number];
export const CLIMATE_PARAMS = ['temperature', 'humidity', 'continentalness', 'erosion', 'weirdness', 'depth'] as const;
export type ClimateParam = (typeof CLIMATE_PARAMS)[number];
/** Campo do noise_router de cada eixo. */
export const ROUTER_FIELD: Record<ClimateNoiseAxis, string> = { temperature: 'temperature', humidity: 'vegetation', erosion: 'erosion', weirdness: 'ridges' };
export interface ClimateAxis {
  /** Tamanho típico das regiões em blocos (xz_scale = 64/escala). */
  scale: number;
  /** Contraste: multiplica o ruído (0..4). */
  amplitude: number;
  /** Deslocamento somado (-1..1): + = mais quente/úmido/erodido/estranho. */
  shift: number;
}
export interface AdvancedClimate { enabled: boolean; temperature: ClimateAxis; humidity: ClimateAxis; erosion: ClimateAxis; weirdness: ClimateAxis }
export type ClimateIntervals = Partial<Record<ClimateParam, [number, number]>>;
export const CLIMATE_DEFAULTS: AdvancedClimate = {
  enabled: false,
  temperature: { scale: 768, amplitude: 1, shift: 0 },
  humidity: { scale: 768, amplitude: 1, shift: 0 },
  erosion: { scale: 512, amplitude: 1, shift: 0 },
  weirdness: { scale: 384, amplitude: 1, shift: 0 },
};
export const EXPLICIT_PRIORITY = 0.02;
export const CLIMATE_NOISE_DEF = { firstOctave: -6, amplitudes: [1, 1, 0.5] };

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
export function climateAxisDensity(noise: string, a: ClimateAxis): unknown {
  const n = { type: 'minecraft:cache_2d', argument: { type: 'minecraft:noise', noise, xz_scale: r6(64 / a.scale), y_scale: 0 } };
  const scaled = a.amplitude === 1 ? n : { type: 'minecraft:mul', argument1: n, argument2: r6(a.amplitude) };
  return a.shift === 0 ? scaled : { type: 'minecraft:add', argument1: scaled, argument2: r6(a.shift) };
}

/** Amostrador APROXIMADO (ruído próprio; temperatura/umidade usam as mesmas seeds do preview legado). */
export class ClimateApprox {
  private n: Record<ClimateNoiseAxis, Fbm2D>;
  constructor(seed: string, private c: AdvancedClimate) {
    this.n = Object.fromEntries(CLIMATE_NOISE_AXES.map((k) => [k, new Fbm2D(`${seed}#${k}`, CLIMATE_NOISE_DEF.amplitudes)])) as Record<ClimateNoiseAxis, Fbm2D>;
  }
  at(axis: ClimateNoiseAxis, x: number, z: number): number { const a = this.c[axis]; return this.n[axis].sample(x, z, 1 / a.scale) * a.amplitude + a.shift; }
}

export interface MultiNoiseRow { biome: string; parameters: Record<ClimateParam, number | [number, number]> & { offset: number } }
/** Fitness do multi_noise (soma das distâncias² às faixas + offset²); menor vence. */
export function nearestRow(rows: readonly MultiNoiseRow[], t: Record<ClimateParam, number>): string {
  let best = rows[0]?.biome ?? '', bd = Infinity;
  for (const r of rows) {
    let d = r.parameters.offset ** 2;
    for (const k of CLIMATE_PARAMS) {
      const v = r.parameters[k], [lo, hi] = typeof v === 'number' ? [v, v] : v, x = t[k];
      const e = x < lo ? lo - x : x > hi ? x - hi : 0;
      d += e * e;
      if (d >= bd) break;
    }
    if (d < bd) { bd = d; best = r.biome; }
  }
  return best;
}

export function validateClimate(c: AdvancedClimate, intervals: { biome: string; intervals?: ClimateIntervals }[]): string[] {
  const out: string[] = [];
  if (!c.enabled) return out;
  for (const k of CLIMATE_NOISE_AXES) {
    const a = c[k];
    if (!a || !(a.scale >= 64 && a.scale <= 16384)) out.push(`Clima ${k}: escala 64..16384`);
    else {
      if (!(a.amplitude >= 0 && a.amplitude <= 4)) out.push(`Clima ${k}: amplitude 0..4`);
      if (!(a.shift >= -1 && a.shift <= 1)) out.push(`Clima ${k}: deslocamento -1..1`);
    }
  }
  intervals.forEach((b, i) => {
    for (const [k, v] of Object.entries(b.intervals ?? {})) {
      if (!(CLIMATE_PARAMS as readonly string[]).includes(k) || !Array.isArray(v) || !(v[0] <= v[1]) || v[0] < -2 || v[1] > 2) out.push(`Bioma extra ${i + 1} (${b.biome}): intervalo ${k} inválido (-2..2, mín ≤ máx)`);
    }
  });
  return out;
}
