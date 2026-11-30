import { blockIdOf, isValidBlockState, isValidRL, parseBlockState } from './resourceLocation';
import { CAVE_STEPS, caveDeco, caveDecoBlocks, caveDecoFeatures, validateCaveDeco, type CaveDecoSpec } from './underground';

/**
 * Vegetação = configured_feature + placed_feature vanilla 1.21.1 na etapa VEGETAL_DECORATION (índice 9):
 * tree (trunk/foliage placers nativos), random_patch + simple_block (plantas, cogumelos pequenos), huge_*_mushroom,
 * seagrass/kelp/sea_pickle, ou reuso de placed_feature existente. Só codecs e campos vanilla.
 */
export const VEGETAL_DECORATION_STEP = 9;

export const VEG_KINDS = ['tree', 'plant', 'mushroom', 'aquatic', 'reuse', 'cave'] as const;
export type VegKind = (typeof VEG_KINDS)[number];

/** Trunk placers sem campos extras além de base_height/height_rand_a/height_rand_b. */
export const TRUNK_PLACERS = ['straight_trunk_placer', 'forking_trunk_placer', 'giant_trunk_placer', 'mega_jungle_trunk_placer', 'dark_oak_trunk_placer', 'fancy_trunk_placer'] as const;
export type TrunkPlacer = (typeof TRUNK_PLACERS)[number];
/** Foliage placers (radius, offset + campo de altura próprio, quando existe). */
export const FOLIAGE_PLACERS = ['blob_foliage_placer', 'bush_foliage_placer', 'fancy_foliage_placer', 'spruce_foliage_placer', 'pine_foliage_placer', 'mega_pine_foliage_placer', 'acacia_foliage_placer', 'dark_oak_foliage_placer'] as const;
export type FoliagePlacer = (typeof FOLIAGE_PLACERS)[number];
/** Nome e faixa do campo de "altura da copa" de cada foliage placer (null = sem campo). */
export const FOLIAGE_HEIGHT_FIELD: Record<FoliagePlacer, { key: string; max: number } | null> = {
  blob_foliage_placer: { key: 'height', max: 16 }, bush_foliage_placer: { key: 'height', max: 16 }, fancy_foliage_placer: { key: 'height', max: 16 },
  spruce_foliage_placer: { key: 'trunk_height', max: 24 }, pine_foliage_placer: { key: 'height', max: 24 }, mega_pine_foliage_placer: { key: 'crown_height', max: 24 },
  acacia_foliage_placer: null, dark_oak_foliage_placer: null,
};

export interface TreeSpec {
  trunk: string; foliage: string; dirt: string;
  trunkPlacer: TrunkPlacer; baseHeight: number; heightRandA: number; heightRandB: number;
  foliagePlacer: FoliagePlacer; foliageRadius: number; foliageOffset: number; foliageHeight: number;
  ignoreVines: boolean;
}
/** random_patch de simple_block com weighted_state_provider. */
export interface PatchSpec { materials: { state: string; weight: number }[]; tries: number; xzSpread: number; ySpread: number }
export interface MushroomSpec { form: 'patch' | 'huge_red' | 'huge_brown'; cap: string; stem: string; radius: number }
export interface AquaticSpec { form: 'seagrass' | 'kelp' | 'sea_pickle'; probability: number; pickles: number }

export interface VegetationDef {
  /** ID estável (a-z 0-9 _): nomeia veg_<id> nos recursos gerados. */
  id: string;
  name: string;
  enabled: boolean;
  kind: VegKind;
  biomes: string[];
  /** Tentativas por chunk (count). */
  count: number;
  /** 1 = todo chunk; N = 1 a cada N chunks (rarity_filter). */
  rarity: number;
  /** null = superfície (heightmap); faixa = busca o chão para baixo a partir de Y aleatório na faixa (environment_scan). */
  altitude: { minY: number; maxY: number } | null;
  /** Blocos/#tags sob a vegetação (vazio = sem filtro). */
  support: string[];
  tree?: TreeSpec;
  patch?: PatchSpec;
  mushroom?: MushroomSpec;
  aquatic?: AquaticSpec;
  /** kind 'cave' (0.8.2): decoração de chão/teto/paredes/submersa; altitude obrigatória. */
  cave?: CaveDecoSpec;
  /** kind 'reuse': placed_feature existente (só associação aos biomas). */
  reuse?: string;
}
export interface VegetationModule { items: VegetationDef[]; [k: string]: unknown }

export const TREE_DEFAULTS: TreeSpec = {
  trunk: 'minecraft:oak_log', foliage: 'minecraft:oak_leaves', dirt: 'minecraft:dirt',
  trunkPlacer: 'straight_trunk_placer', baseHeight: 4, heightRandA: 2, heightRandB: 0,
  foliagePlacer: 'blob_foliage_placer', foliageRadius: 2, foliageOffset: 0, foliageHeight: 3, ignoreVines: true,
};
export const PATCH_DEFAULTS: PatchSpec = { materials: [{ state: 'minecraft:short_grass', weight: 3 }, { state: 'minecraft:poppy', weight: 1 }], tries: 32, xzSpread: 7, ySpread: 3 };
export const MUSHROOM_DEFAULTS: MushroomSpec = { form: 'patch', cap: 'minecraft:red_mushroom_block[down=false]', stem: 'minecraft:mushroom_stem[up=false,down=false]', radius: 2 };
export const AQUATIC_DEFAULTS: AquaticSpec = { form: 'seagrass', probability: 0.3, pickles: 4 };

export function newVegetation(kind: VegKind, id: string, name: string): VegetationDef {
  const base: VegetationDef = { id, name, enabled: true, kind, biomes: [], count: 1, rarity: 1, altitude: null, support: [] };
  if (kind === 'tree') return { ...base, count: 2, support: ['#minecraft:dirt'], tree: structuredClone(TREE_DEFAULTS) };
  if (kind === 'plant') return { ...base, rarity: 2, support: ['#minecraft:dirt'], patch: structuredClone(PATCH_DEFAULTS) };
  if (kind === 'mushroom') return { ...base, rarity: 4, support: ['#minecraft:dirt'], mushroom: structuredClone(MUSHROOM_DEFAULTS), patch: { ...structuredClone(PATCH_DEFAULTS), materials: [{ state: 'minecraft:brown_mushroom', weight: 1 }, { state: 'minecraft:red_mushroom', weight: 1 }], tries: 16 } };
  if (kind === 'aquatic') return { ...base, count: 16, aquatic: structuredClone(AQUATIC_DEFAULTS) };
  if (kind === 'cave') return { ...base, count: 20, altitude: { minY: -56, maxY: 40 }, support: ['#minecraft:moss_replaceable'], cave: caveDeco({}) };
  return { ...base, reuse: 'minecraft:flower_default' };
}

export function newVegetationId(items: readonly { id: string }[], base = 'veg'): string {
  const clean = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'veg';
  let id = clean, n = 2;
  while (items.some((o) => o.id === id)) id = `${clean}_${n++}`;
  return id;
}

export const vegFeatureId = (ns: string, v: VegetationDef) => (v.kind === 'reuse' && v.reuse) || `${ns}:veg_${v.id}`;
const isTag = (t: string) => t.startsWith('#');
const validRef = (t: string) => (isTag(t) ? isValidRL(t.slice(1)) : isValidRL(t));

export interface VegIssue { field: string; message: string }
export function validateVegetation(v: VegetationDef): VegIssue[] {
  const out: VegIssue[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  const state = (field: string, s: string) => { if (!isValidBlockState(s)) e(field, `Blockstate inválido: "${s}"`); };
  if (!/^[a-z0-9_]{1,48}$/.test(v.id)) e('id', `ID inválido "${v.id}" (a-z 0-9 _).`);
  if (!(VEG_KINDS as readonly string[]).includes(v.kind)) e('kind', `Tipo inválido: ${v.kind}`);
  v.biomes.forEach((b) => { if (!isValidRL(b)) e('biomes', `Bioma inválido: "${b}"`); });
  if (v.kind === 'reuse') { if (!v.reuse || !isValidRL(v.reuse)) e('reuse', `placed_feature inválida: "${v.reuse ?? ''}"`); return out; }
  if (!int(v.count, 0, 256)) e('count', 'Tentativas por chunk 0..256.');
  if (!int(v.rarity, 1, 1 << 20)) e('rarity', 'Raridade ≥ 1.');
  if (v.altitude && (!Number.isInteger(v.altitude.minY) || !Number.isInteger(v.altitude.maxY) || v.altitude.minY > v.altitude.maxY)) e('altitude', 'Altitude mínima ≤ máxima (inteiros).');
  v.support.forEach((s, i) => { if (!validRef(s)) e(`support[${i}]`, `Bloco/#tag inválido: "${s}"`); });
  const patch = (p?: PatchSpec) => {
    if (!p) return e('patch', 'Configuração de grupo ausente.');
    if (!p.materials.length) e('patch.materials', 'Pelo menos um material.');
    p.materials.forEach((m, i) => { state(`patch.materials[${i}]`, m.state); if (!int(m.weight, 1, 1000)) e(`patch.materials[${i}].weight`, 'Peso 1..1000.'); });
    if (!int(p.tries, 1, 1024)) e('patch.tries', 'Tentativas do grupo 1..1024.');
    if (!int(p.xzSpread, 0, 16)) e('patch.xzSpread', 'Espalhamento horizontal 0..16.');
    if (!int(p.ySpread, 0, 16)) e('patch.ySpread', 'Espalhamento vertical 0..16.');
  };
  if (v.kind === 'tree') {
    const t = v.tree;
    if (!t) { e('tree', 'Configuração da árvore ausente.'); return out; }
    state('tree.trunk', t.trunk); state('tree.foliage', t.foliage); state('tree.dirt', t.dirt);
    if (!(TRUNK_PLACERS as readonly string[]).includes(t.trunkPlacer)) e('tree.trunkPlacer', `Trunk placer não suportado: ${t.trunkPlacer}`);
    if (!(FOLIAGE_PLACERS as readonly string[]).includes(t.foliagePlacer)) e('tree.foliagePlacer', `Foliage placer não suportado: ${t.foliagePlacer}`);
    if (!int(t.baseHeight, 0, 32)) e('tree.baseHeight', 'Altura base 0..32.');
    if (!int(t.heightRandA, 0, 24) || !int(t.heightRandB, 0, 24)) e('tree.heightRandA', 'Variações de altura 0..24.');
    if (!int(t.foliageRadius, 0, 16)) e('tree.foliageRadius', 'Raio da copa 0..16.');
    if (!int(t.foliageOffset, 0, 16)) e('tree.foliageOffset', 'Deslocamento da copa 0..16.');
    const hf = FOLIAGE_HEIGHT_FIELD[t.foliagePlacer];
    if (hf && !int(t.foliageHeight, 0, hf.max)) e('tree.foliageHeight', `Altura da copa 0..${hf.max}.`);
  } else if (v.kind === 'plant') patch(v.patch);
  else if (v.kind === 'mushroom') {
    const m = v.mushroom;
    if (!m) { e('mushroom', 'Configuração ausente.'); return out; }
    if (m.form === 'patch') patch(v.patch);
    else { state('mushroom.cap', m.cap); state('mushroom.stem', m.stem); if (!int(m.radius, 0, 8)) e('mushroom.radius', 'Raio do chapéu 0..8.'); }
  } else if (v.kind === 'cave') {
    if (!v.altitude) e('altitude', 'Decoração de caverna exige faixa vertical.');
    for (const is of validateCaveDeco(v.cave, v.support)) out.push(is);
  } else if (v.kind === 'aquatic') {
    const a = v.aquatic;
    if (!a) { e('aquatic', 'Configuração ausente.'); return out; }
    if (a.form === 'seagrass' && !(a.probability >= 0 && a.probability <= 1)) e('aquatic.probability', 'Probabilidade de capim alto 0..1.');
    if (a.form === 'sea_pickle' && !int(a.pickles, 0, 256)) e('aquatic.pickles', 'Pepinos-do-mar 0..256.');
  }
  return out;
}

const stateJson = (s: string) => { const { id, properties } = parseBlockState(s); return properties ? { Name: id, Properties: properties } : { Name: id }; };
const simple = (s: string) => ({ type: 'minecraft:simple_state_provider', state: stateJson(s) });

/** Predicado de suporte: bloco abaixo ∈ support (lista de blocos e/ou #tags). null = sem filtro. */
function supportPredicate(support: string[]): unknown | null {
  const blocks = support.filter((s) => !isTag(s)), tags = support.filter(isTag);
  const preds = [...(blocks.length ? [{ type: 'minecraft:matching_blocks', offset: [0, -1, 0], blocks }] : []), ...tags.map((t) => ({ type: 'minecraft:matching_blocks', offset: [0, -1, 0], blocks: t }))];
  return preds.length === 0 ? null : preds.length === 1 ? preds[0] : { type: 'minecraft:any_of', predicates: preds };
}
const AIR = { type: 'minecraft:matching_blocks', blocks: 'minecraft:air' };

/** Posicionamento compartilhado: frequência → quadrado do chunk → superfície (heightmap) ou faixa de altitude → filtros → bioma. */
function placement(v: VegetationDef, heightmap: string, opts: { dry?: boolean; supportFilter?: boolean } = {}): unknown[] {
  const sup = opts.supportFilter === false ? null : supportPredicate(v.support);
  const out: unknown[] = [];
  if (v.count !== 1) out.push({ type: 'minecraft:count', count: v.count });
  if (v.rarity > 1) out.push({ type: 'minecraft:rarity_filter', chance: v.rarity });
  out.push({ type: 'minecraft:in_square' });
  if (v.altitude) {
    out.push({ type: 'minecraft:height_range', height: { type: 'minecraft:uniform', min_inclusive: { absolute: v.altitude.minY }, max_inclusive: { absolute: v.altitude.maxY } } });
    out.push({ type: 'minecraft:environment_scan', direction_of_search: 'down', max_steps: 32, allowed_search_condition: AIR,
      target_condition: sup ? { type: 'minecraft:all_of', predicates: [AIR, sup] } : { type: 'minecraft:all_of', predicates: [AIR, { type: 'minecraft:solid', offset: [0, -1, 0] }] } });
  } else {
    if (opts.dry) out.push({ type: 'minecraft:surface_water_depth_filter', max_water_depth: 0 });
    out.push({ type: 'minecraft:heightmap', heightmap });
    if (sup) out.push({ type: 'minecraft:block_predicate_filter', predicate: sup });
  }
  out.push({ type: 'minecraft:biome' });
  return out;
}

function patchFeature(v: VegetationDef, p: PatchSpec) {
  const sup = supportPredicate(v.support);
  const toPlace = p.materials.length === 1 ? simple(p.materials[0].state) : { type: 'minecraft:weighted_state_provider', entries: p.materials.map((m) => ({ data: stateJson(m.state), weight: m.weight })) };
  return {
    type: 'minecraft:random_patch',
    config: {
      tries: p.tries, xz_spread: p.xzSpread, y_spread: p.ySpread,
      feature: {
        feature: { type: 'minecraft:simple_block', config: { to_place: toPlace } },
        placement: [{ type: 'minecraft:block_predicate_filter', predicate: sup ? { type: 'minecraft:all_of', predicates: [AIR, sup] } : AIR }],
      },
    },
  };
}

function treeFeature(t: TreeSpec) {
  const hf = FOLIAGE_HEIGHT_FIELD[t.foliagePlacer];
  return {
    type: 'minecraft:tree',
    config: {
      trunk_provider: simple(t.trunk),
      trunk_placer: { type: `minecraft:${t.trunkPlacer}`, base_height: t.baseHeight, height_rand_a: t.heightRandA, height_rand_b: t.heightRandB },
      foliage_provider: simple(t.foliage),
      foliage_placer: { type: `minecraft:${t.foliagePlacer}`, radius: t.foliageRadius, offset: t.foliageOffset, ...(hf ? { [hf.key]: t.foliageHeight } : {}) },
      dirt_provider: simple(t.dirt),
      minimum_size: { type: 'minecraft:two_layers_feature_size', limit: 1, lower_size: 0, upper_size: 1 },
      decorators: [],
      ignore_vines: t.ignoreVines,
      force_dirt: false,
    },
  };
}

/** configured_feature + placed_feature (vazio se reutiliza placed_feature existente). */
export function generateVegetationFeatures(ns: string, v: VegetationDef): Record<string, unknown> {
  if (v.kind === 'reuse') return {};
  if (v.kind === 'cave') {
    const c = caveDecoFeatures(v.cave!, { count: v.count, rarity: v.rarity, minY: v.altitude?.minY ?? -64, maxY: v.altitude?.maxY ?? 0, support: v.support });
    return {
      ...(c.configured ? { [`data/${ns}/worldgen/configured_feature/veg_${v.id}.json`]: c.configured } : {}),
      [`data/${ns}/worldgen/placed_feature/veg_${v.id}.json`]: { feature: c.feature ?? `${ns}:veg_${v.id}`, placement: c.placement },
    };
  }
  let configured: unknown, place: unknown[];
  if (v.kind === 'tree') { configured = treeFeature(v.tree!); place = placement(v, 'OCEAN_FLOOR', { dry: true }); }
  else if (v.kind === 'plant' || (v.kind === 'mushroom' && v.mushroom!.form === 'patch')) { configured = patchFeature(v, v.patch!); place = placement(v, 'MOTION_BLOCKING', { supportFilter: false }); }
  else if (v.kind === 'mushroom') {
    const m = v.mushroom!;
    configured = { type: m.form === 'huge_red' ? 'minecraft:huge_red_mushroom' : 'minecraft:huge_brown_mushroom', config: { cap_provider: simple(m.cap), stem_provider: simple(m.stem), foliage_radius: m.radius } };
    place = placement(v, 'OCEAN_FLOOR', { dry: true });
  } else {
    const a = v.aquatic!;
    configured = a.form === 'seagrass' ? { type: 'minecraft:seagrass', config: { probability: a.probability } }
      : a.form === 'kelp' ? { type: 'minecraft:kelp', config: {} } : { type: 'minecraft:sea_pickle', config: { count: a.pickles } };
    place = placement(v, 'OCEAN_FLOOR_WG');
  }
  return {
    [`data/${ns}/worldgen/configured_feature/veg_${v.id}.json`]: configured,
    [`data/${ns}/worldgen/placed_feature/veg_${v.id}.json`]: { feature: `${ns}:veg_${v.id}`, placement: place },
  };
}

export function vegetationReferencedIds(v: VegetationDef): { blocks: string[]; tags: string[]; biomes: string[]; features: string[] } {
  const blocks: string[] = [], tags: string[] = [];
  const st = (s?: string) => { if (s && isValidBlockState(s)) blocks.push(blockIdOf(s)); };
  if (v.kind !== 'reuse') {
    for (const s of v.support) if (isTag(s)) tags.push(s.slice(1)); else if (isValidRL(s)) blocks.push(s);
    if (v.kind === 'tree' && v.tree) { st(v.tree.trunk); st(v.tree.foliage); st(v.tree.dirt); }
    if (v.kind === 'plant' || (v.kind === 'mushroom' && v.mushroom?.form === 'patch')) v.patch?.materials.forEach((m) => st(m.state));
    if (v.kind === 'mushroom' && v.mushroom?.form !== 'patch') { st(v.mushroom?.cap); st(v.mushroom?.stem); }
    if (v.kind === 'cave' && v.cave) caveDecoBlocks(v.cave).forEach(st);
  }
  const features = v.kind === 'reuse' && v.reuse ? [v.reuse] : v.kind === 'cave' && v.cave?.form === 'feature' && isValidRL(v.cave.feature) ? [v.cave.feature] : [];
  return { blocks: [...new Set(blocks)], tags: [...new Set(tags)], biomes: [...new Set(v.biomes)], features };
}

/** Altura aproximada (mín..máx) do tronco: base + 0..a + 0..b. */
export const treeHeightRange = (t: TreeSpec) => [t.baseHeight, t.baseHeight + t.heightRandA + t.heightRandB] as const;
/** Tentativas esperadas por chunk (antes de suporte/bioma/espaço). */
export const vegAttemptsPerChunk = (v: VegetationDef) => v.count / Math.max(1, v.rarity);

/** Etapa de geração (índice em `features` do bioma + nome do biome modifier). */
export const vegStep = (v: VegetationDef): { index: number; name: string } => (v.kind === 'cave' && v.cave ? { index: CAVE_STEPS[v.cave.step], name: v.cave.step } : { index: VEGETAL_DECORATION_STEP, name: 'vegetal_decoration' });
