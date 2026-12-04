// 1.3: configured_carver (cave/nether_cave/canyon) — construtor com os campos dos codecs 1.21.1 e leitura de
// configurações existentes. Campos desconhecidos de carvers importados são preservados pelo editor (setPath).
import { isObject } from './json';

export const CARVER_TYPES = ['minecraft:cave', 'minecraft:nether_cave', 'minecraft:canyon'] as const;
export type CarverType = (typeof CARVER_TYPES)[number];

export interface CarverDef {
  type: CarverType;
  /** Probabilidade por chunk, 0..1. */
  probability: number;
  /** Distribuição vertical (uniform entre minY e maxY absolutos). */
  minY: number; maxY: number;
  /** Achatamento vertical (yScale), 0.1..3. */
  yScale: number;
  /** Abaixo deste Y o vazio vira lava (vanilla: fundo+8). */
  lavaLevel: number;
  /** Tag de blocos substituíveis. */
  replaceable: string;
  /** cave/nether_cave: multiplicadores de raio e nível do piso. */
  horizontalRadius: number; verticalRadius: number; floorLevel: number;
  /** canyon: rotação vertical e forma. */
  verticalRotation: number; distanceFactor: number; thickness: number; widthSmoothness: number; horizontalRadiusFactor: number; verticalRadiusDefault: number; verticalRadiusCenter: number;
}

export const CARVER_DEFAULTS: Record<CarverType, CarverDef> = {
  'minecraft:cave': { type: 'minecraft:cave', probability: 0.15, minY: -56, maxY: 180, yScale: 0.5, lavaLevel: -56, replaceable: '#minecraft:overworld_carver_replaceables', horizontalRadius: 1, verticalRadius: 1, floorLevel: -0.7, verticalRotation: 0, distanceFactor: 0, thickness: 0, widthSmoothness: 0, horizontalRadiusFactor: 0, verticalRadiusDefault: 0, verticalRadiusCenter: 0 },
  'minecraft:nether_cave': { type: 'minecraft:nether_cave', probability: 0.2, minY: 0, maxY: 126, yScale: 0.5, lavaLevel: 10, replaceable: '#minecraft:nether_carver_replaceables', horizontalRadius: 1, verticalRadius: 1, floorLevel: -0.7, verticalRotation: 0, distanceFactor: 0, thickness: 0, widthSmoothness: 0, horizontalRadiusFactor: 0, verticalRadiusDefault: 0, verticalRadiusCenter: 0 },
  'minecraft:canyon': { type: 'minecraft:canyon', probability: 0.01, minY: 10, maxY: 67, yScale: 3, lavaLevel: -56, replaceable: '#minecraft:overworld_carver_replaceables', horizontalRadius: 1, verticalRadius: 1, floorLevel: 0, verticalRotation: 0.125, distanceFactor: 0.75, thickness: 3, widthSmoothness: 3, horizontalRadiusFactor: 1, verticalRadiusDefault: 1, verticalRadiusCenter: 0 },
};

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
/** UniformFloat exige max > min (codec). */
const uniformFloat = (a: number, b: number) => ({ type: 'minecraft:uniform', min_inclusive: r6(Math.min(a, b)), max_exclusive: r6(Math.max(b, a + 1e-3)) });

/** JSON nativo do configured_carver. */
export function buildCarver(d: CarverDef): Record<string, unknown> {
  const base: Record<string, unknown> = {
    probability: r6(d.probability),
    y: { type: 'minecraft:uniform', min_inclusive: { absolute: Math.round(d.minY) }, max_inclusive: { absolute: Math.round(d.maxY) } },
    yScale: d.type === 'minecraft:canyon' ? r6(d.yScale) : uniformFloat(d.yScale * 0.2, d.yScale * 1.8),
    lava_level: { absolute: Math.round(d.lavaLevel) },
    replaceable: d.replaceable,
  };
  if (d.type === 'minecraft:canyon') Object.assign(base, {
    vertical_rotation: uniformFloat(-d.verticalRotation, d.verticalRotation),
    shape: { distance_factor: uniformFloat(d.distanceFactor, 1), thickness: { type: 'minecraft:trapezoid', min: 0, max: r6(d.thickness * 2), plateau: r6(d.thickness) }, width_smoothness: Math.round(d.widthSmoothness), horizontal_radius_factor: uniformFloat(d.horizontalRadiusFactor * 0.75, d.horizontalRadiusFactor), vertical_radius_default_factor: r6(d.verticalRadiusDefault), vertical_radius_center_factor: r6(d.verticalRadiusCenter) },
  });
  else Object.assign(base, { horizontal_radius_multiplier: uniformFloat(d.horizontalRadius * 0.7, d.horizontalRadius * 1.4), vertical_radius_multiplier: uniformFloat(d.verticalRadius * 0.8, d.verticalRadius * 1.3), floor_level: uniformFloat(d.floorLevel - 0.3, d.floorLevel + 0.3) });
  return { type: d.type, config: base };
}

/** Campos editáveis de um configured_carver existente (caminho → rótulo), lidos do JSON; o resto fica intacto. */
export const CARVER_FIELDS: { key: string[]; label: string; type: 'number' | 'int' | 'string' }[] = [
  { key: ['config', 'probability'], label: 'Probabilidade por chunk', type: 'number' },
  { key: ['config', 'y', 'min_inclusive', 'absolute'], label: 'Y mínimo', type: 'int' },
  { key: ['config', 'y', 'max_inclusive', 'absolute'], label: 'Y máximo', type: 'int' },
  { key: ['config', 'yScale'], label: 'yScale (constante)', type: 'number' },
  { key: ['config', 'yScale', 'min_inclusive'], label: 'yScale mín.', type: 'number' },
  { key: ['config', 'yScale', 'max_exclusive'], label: 'yScale máx.', type: 'number' },
  { key: ['config', 'lava_level', 'absolute'], label: 'Nível da lava (Y)', type: 'int' },
  { key: ['config', 'lava_level', 'above_bottom'], label: 'Nível da lava (fundo+)', type: 'int' },
  { key: ['config', 'replaceable'], label: 'Substituíveis (tag)', type: 'string' },
  { key: ['config', 'horizontal_radius_multiplier', 'min_inclusive'], label: 'Raio horizontal mín.', type: 'number' },
  { key: ['config', 'horizontal_radius_multiplier', 'max_exclusive'], label: 'Raio horizontal máx.', type: 'number' },
  { key: ['config', 'vertical_radius_multiplier', 'min_inclusive'], label: 'Raio vertical mín.', type: 'number' },
  { key: ['config', 'vertical_radius_multiplier', 'max_exclusive'], label: 'Raio vertical máx.', type: 'number' },
  { key: ['config', 'shape', 'thickness', 'plateau'], label: 'Espessura (canyon)', type: 'number' },
  { key: ['config', 'shape', 'width_smoothness'], label: 'Suavidade da largura (canyon)', type: 'int' },
];

/** Resumo de qualquer configured_carver (vanilla ou modded) para listas e preview. */
export function carverSummary(json: unknown): { type: string; probability: number | null; yRange: [number | null, number | null]; replaceable: string | null; known: boolean } {
  const c = isObject(json) && isObject(json.config) ? json.config : {};
  const y = isObject(c.y) ? c.y : {};
  const abs = (a: unknown) => (isObject(a) && typeof a.absolute === 'number' ? a.absolute : null);
  const type = isObject(json) ? String(json.type) : '?';
  return { type, probability: typeof c.probability === 'number' ? c.probability : null, yRange: [abs(y.min_inclusive), abs(y.max_inclusive)], replaceable: typeof c.replaceable === 'string' ? c.replaceable : null, known: (CARVER_TYPES as readonly string[]).includes(type) };
}
