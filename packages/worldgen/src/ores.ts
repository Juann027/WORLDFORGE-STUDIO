import { blockIdOf, isValidBlockState, isValidRL, parseBlockState } from './resourceLocation';

/**
 * Minérios = configured_feature `minecraft:ore` + placed_feature (count, rarity_filter, in_square, height_range, biome),
 * injetados na etapa UNDERGROUND_ORES (índice 6) dos biomas. Tudo worldgen vanilla 1.21.1.
 */
export const UNDERGROUND_ORES_STEP = 6;

export interface OreTarget {
  /** Bloco ("minecraft:stone") ou tag ("#minecraft:stone_ore_replaceables") substituível. */
  target: string;
  /** Blockstate do minério (aceita "mod:id[prop=v]"). */
  state: string;
}

export interface OreDef {
  /** ID estável (a-z 0-9 _), nomeia ore_<id> nos recursos gerados. */
  id: string;
  name: string;
  enabled: boolean;
  targets: OreTarget[];
  minY: number;
  maxY: number;
  distribution: 'uniform' | 'triangle';
  /** Tamanho do veio (parâmetro `size` do ore; não é contagem de blocos). */
  size: number;
  /** Tentativas por chunk (count). */
  count: number;
  /** 1 = todo chunk; N = em média 1 a cada N chunks (rarity_filter). */
  rarity: number;
  /** discard_chance_on_air_exposure, 0..1. */
  discardOnAir: number;
  biomes: string[];
  /** Reutilizar placed_feature existente (ex.: minecraft:ore_diamond): nada é gerado, só a associação aos biomas. */
  reuse?: string;
}

export interface OresModule { ores: OreDef[]; [k: string]: unknown }

export const ORE_DEFAULTS: Omit<OreDef, 'id' | 'name'> = {
  enabled: true,
  targets: [
    { target: '#minecraft:stone_ore_replaceables', state: 'minecraft:iron_ore' },
    { target: '#minecraft:deepslate_ore_replaceables', state: 'minecraft:deepslate_iron_ore' },
  ],
  minY: -24, maxY: 56, distribution: 'triangle', size: 9, count: 10, rarity: 1, discardOnAir: 0, biomes: [],
};

export function newOreId(ores: readonly OreDef[], base = 'ore'): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'ore';
  let id = clean, n = 2;
  while (ores.some((o) => o.id === id)) id = `${clean}_${n++}`;
  return id;
}

const isTag = (t: string) => t.startsWith('#');
export const oreFeatureId = (ns: string, o: OreDef) => o.reuse || `${ns}:ore_${o.id}`;

export interface OreIssue { field: string; message: string }
export function validateOre(o: OreDef, minY = -2032, maxY = 2031): OreIssue[] {
  const out: OreIssue[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  if (!/^[a-z0-9_]{1,48}$/.test(o.id)) e('id', `ID inválido "${o.id}" (a-z 0-9 _).`);
  if (o.reuse !== undefined && o.reuse !== '') { if (!isValidRL(o.reuse)) e('reuse', `placed_feature inválida: "${o.reuse}"`); }
  else {
    if (!o.targets.length) e('targets', 'Pelo menos um target.');
    o.targets.forEach((t, i) => {
      if (isTag(t.target) ? !isValidRL(t.target.slice(1)) : !isValidRL(t.target)) e(`targets[${i}].target`, `Bloco/tag inválido: "${t.target}"`);
      if (!isValidBlockState(t.state)) e(`targets[${i}].state`, `Blockstate inválido: "${t.state}"`);
    });
    if (!Number.isInteger(o.minY) || !Number.isInteger(o.maxY) || o.minY > o.maxY) e('minY', 'Altitude mínima deve ser ≤ máxima (inteiros).');
    else if (o.minY < minY || o.maxY > maxY) e('maxY', `Altitudes fora do mundo (${minY}..${maxY}): tentativas fora dele são descartadas.`);
    if (!Number.isInteger(o.size) || o.size < 0 || o.size > 64) e('size', 'Tamanho do veio 0..64.');
    if (!Number.isInteger(o.count) || o.count < 0 || o.count > 256) e('count', 'Tentativas por chunk 0..256.');
    if (!Number.isInteger(o.rarity) || o.rarity < 1) e('rarity', 'Raridade ≥ 1 (1 = todo chunk).');
    if (!(o.discardOnAir >= 0 && o.discardOnAir <= 1)) e('discardOnAir', 'Descarte exposto ao ar 0..1.');
  }
  o.biomes.forEach((b) => { if (!isValidRL(b)) e('biomes', `Bioma inválido: "${b}"`); });
  return out;
}

const stateJson = (s: string) => { const { id, properties } = parseBlockState(s); return properties ? { Name: id, Properties: properties } : { Name: id }; };

/** configured_feature + placed_feature do minério (vazio se reutiliza uma feature existente). */
export function generateOreFeatures(ns: string, o: OreDef): Record<string, unknown> {
  if (o.reuse) return {};
  const configured = {
    type: 'minecraft:ore',
    config: {
      size: o.size,
      discard_chance_on_air_exposure: o.discardOnAir,
      targets: o.targets.map((t) => ({
        target: isTag(t.target) ? { predicate_type: 'minecraft:tag_match', tag: t.target.slice(1) } : { predicate_type: 'minecraft:block_match', block: t.target },
        state: stateJson(t.state),
      })),
    },
  };
  const height = o.distribution === 'triangle'
    ? { type: 'minecraft:trapezoid', min_inclusive: { absolute: o.minY }, max_inclusive: { absolute: o.maxY }, plateau: 0 }
    : { type: 'minecraft:uniform', min_inclusive: { absolute: o.minY }, max_inclusive: { absolute: o.maxY } };
  const placed = {
    feature: `${ns}:ore_${o.id}`,
    placement: [
      { type: 'minecraft:count', count: o.count },
      ...(o.rarity > 1 ? [{ type: 'minecraft:rarity_filter', chance: o.rarity }] : []),
      { type: 'minecraft:in_square' },
      { type: 'minecraft:height_range', height },
      { type: 'minecraft:biome' },
    ],
  };
  return {
    [`data/${ns}/worldgen/configured_feature/ore_${o.id}.json`]: configured,
    [`data/${ns}/worldgen/placed_feature/ore_${o.id}.json`]: placed,
  };
}

export function oreReferencedIds(o: OreDef): { blocks: string[]; tags: string[]; biomes: string[]; features: string[] } {
  const blocks: string[] = [], tags: string[] = [];
  if (!o.reuse) for (const t of o.targets) {
    if (isTag(t.target)) tags.push(t.target.slice(1)); else if (isValidRL(t.target)) blocks.push(t.target);
    if (isValidBlockState(t.state)) blocks.push(blockIdOf(t.state));
  }
  return { blocks: [...new Set(blocks)], tags: [...new Set(tags)], biomes: [...new Set(o.biomes)], features: o.reuse ? [o.reuse] : [] };
}

/**
 * Perfil vertical APROXIMADO das tentativas (peso relativo por Y; soma = tentativas esperadas por chunk).
 * Não é contagem de blocos: alvos ausentes, cavernas e descarte reduzem o resultado real.
 */
export function oreAttemptProfile(o: OreDef, fromY: number, toY: number): { y: number; w: number }[] {
  const span = o.maxY - o.minY + 1, perChunk = o.count / Math.max(1, o.rarity);
  const out: { y: number; w: number }[] = [];
  for (let y = fromY; y <= toY; y++) {
    let w = 0;
    if (y >= o.minY && y <= o.maxY) {
      if (o.distribution === 'uniform') w = 1 / span;
      else { const half = span / 2, mid = (o.minY + o.maxY) / 2; w = Math.max(0, 1 - Math.abs(y - mid) / half) / half; }
    }
    out.push({ y, w: w * perChunk });
  }
  return out;
}

/**
 * Injeta a placed_feature na etapa UNDERGROUND_ORES de um JSON de bioma (cópia). Normaliza entradas string → lista e não
 * duplica se a feature já estiver em qualquer etapa. Retorna null se a etapa é uma tag (não editável sem perder a tag).
 */
export function injectOreFeature(biome: unknown, featureId: string): unknown | null {
  const b = structuredClone(biome) as Record<string, unknown>;
  const steps = Array.isArray(b.features) ? [...(b.features as unknown[])] : [];
  const has = steps.some((s) => s === featureId || (Array.isArray(s) && s.includes(featureId)));
  if (has) return b;
  while (steps.length <= UNDERGROUND_ORES_STEP) steps.push([]);
  const cur = steps[UNDERGROUND_ORES_STEP];
  if (typeof cur === 'string' && cur.startsWith('#')) return null;
  steps[UNDERGROUND_ORES_STEP] = [...(Array.isArray(cur) ? cur : typeof cur === 'string' ? [cur] : []), featureId];
  b.features = steps;
  return b;
}
