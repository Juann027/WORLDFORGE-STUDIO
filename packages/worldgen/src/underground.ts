import { isValidBlockState, isValidRL, parseBlockState } from './resourceLocation';

/**
 * Underground (0.8.2): só mecanismos nativos do 1.21.1.
 * - Cavernas: density functions combinadas por `min` no final_density (ar onde D < 0), uma por gerador.
 * - Aquíferos: aquifers_enabled + campos do noise_router barrier / fluid_level_floodedness / fluid_level_spread / lava.
 * - Biomas subterrâneos: parâmetro `depth` do multi_noise com o router `depth` = densidade do terreno / 128
 *   (≈ blocos abaixo da superfície gerada / 128). Superfície cobre depth [-2, d0]; faixas [d_i, d_{i+1}) sem lacunas.
 * - Decoração: configured/placed features vanilla (vegetation_patch, waterlogged_vegetation_patch, block_column,
 *   random_patch+simple_block, multiface_growth ou configured_feature existente) via módulo Vegetation (kind 'cave').
 */
export const CAVE_SHAPES = ['cheese', 'spaghetti', 'tunnel', 'fissure'] as const;
export type CaveShape = (typeof CAVE_SHAPES)[number];
export interface CaveGenerator {
  id: string;
  enabled: boolean;
  shape: CaveShape;
  /** Tamanho horizontal típico em blocos (xz_scale = 64/scale). */
  scale: number;
  /** y_scale = xz_scale × verticalStretch (<1 = formas altas/fissuras; >1 = achatadas/túneis horizontais). */
  verticalStretch: number;
  /** Abertura: cheese = fração de ar; espaguete/túnel/fissura = largura do tubo em unidades de ruído. */
  opening: number;
  /** Intensidade = amplitude da 2ª oitava (irregularidade das paredes), 0..1. */
  roughness: number;
  /** Fração do mundo onde o gerador atua (máscara de ruído de baixa frequência), 0..1. */
  frequency: number;
  minY: number;
  maxY: number;
}
export interface AquiferConfig {
  enabled: boolean;
  /** Somado ao ruído de inundação: + = mais cavernas alagadas, − = mais secas. -1..1. */
  floodedness: number;
  /** Multiplicador da variação do nível de fluido entre bolsões. 0..4. */
  spread: number;
  /** Multiplicador das barreiras entre aquíferos. 0..4. */
  barrier: number;
  /** Bolsões de lava (ruído `lava`) nas regiões profundas. */
  lava: boolean;
}
export interface UndergroundBiome { biome: string; /** Começa N blocos abaixo da superfície gerada. */ minDepth: number; temperature: number; humidity: number }

export const AQUIFER_DEFAULTS: AquiferConfig = { enabled: false, floodedness: 0, spread: 1, barrier: 1, lava: false };
export const DEPTH_SCALE = 128;
export const CAVE_SHAPE_DEFAULTS: Record<CaveShape, Omit<CaveGenerator, 'id' | 'enabled' | 'shape' | 'minY' | 'maxY'>> = {
  cheese: { scale: 96, verticalStretch: 0.67, opening: 0.22, roughness: 0.5, frequency: 1 },
  spaghetti: { scale: 64, verticalStretch: 1, opening: 0.07, roughness: 0.5, frequency: 1 },
  tunnel: { scale: 48, verticalStretch: 2.5, opening: 0.05, roughness: 0.3, frequency: 1 },
  fissure: { scale: 24, verticalStretch: 0.12, opening: 0.035, roughness: 0.6, frequency: 0.6 },
};
export function newCaveGenerator(shape: CaveShape, taken: readonly { id: string }[], minY: number, maxY: number): CaveGenerator {
  let n = 1; while (taken.some((g) => g.id === `${shape}${n}`)) n++;
  return { id: `${shape}${n}`, enabled: true, shape, ...CAVE_SHAPE_DEFAULTS[shape], minY, maxY };
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const fold = (type: 'minecraft:min' | 'minecraft:max', xs: unknown[]): unknown => xs.reduce((a, b) => ({ type, argument1: a, argument2: b }));
const add = (a: unknown, b: unknown) => ({ type: 'minecraft:add', argument1: a, argument2: b });
const mul = (a: unknown, b: unknown) => ({ type: 'minecraft:mul', argument1: a, argument2: b });
const abs = (a: unknown) => ({ type: 'minecraft:abs', argument: a });
const ygrad = (from_y: number, to_y: number, from_value: number, to_value: number) => ({ type: 'minecraft:y_clamped_gradient', from_y, to_y, from_value, to_value });
export const caveNoiseName = (path: string, g: CaveGenerator, part: '' | 'b' | 'm') => `${path}_cave_${g.id}${part ? `_${part}` : ''}`;
const twoNoise = (s: CaveShape) => s === 'spaghetti' || s === 'tunnel';

/** Densidade de um gerador (ar onde < 0) + noises que ele usa. */
export function caveDensity(ns: string, path: string, g: CaveGenerator): { density: unknown; noises: Record<string, unknown> } {
  const xz = r6(64 / g.scale), y = r6(xz * g.verticalStretch);
  const nz = (part: '' | 'b') => ({ type: 'minecraft:noise', noise: `${ns}:${caveNoiseName(path, g, part)}`, xz_scale: xz, y_scale: y });
  let d: unknown;
  if (g.shape === 'cheese') d = add(mul(nz(''), -1), r6(0.6 - g.opening));
  else if (twoNoise(g.shape)) d = add({ type: 'minecraft:max', argument1: abs(nz('')), argument2: abs(nz('b')) }, r6(-g.opening));
  else d = add(abs(nz('')), r6(-g.opening));
  // Fora de [minY, maxY] → sólido (+2); dentro → -10 (neutro no max).
  const guards: unknown[] = [d, ygrad(g.minY - 4, g.minY, 2, -10), ygrad(g.maxY, g.maxY + 4, -10, 2)];
  if (g.frequency < 1) guards.push(add(mul({ type: 'minecraft:noise', noise: `${ns}:${caveNoiseName(path, g, 'm')}`, xz_scale: 0.25, y_scale: 0.125 }, -1), r6(1 - 2 * g.frequency)));
  const noises: Record<string, unknown> = { [caveNoiseName(path, g, '')]: { firstOctave: -6, amplitudes: [1, r6(g.roughness)] } };
  if (twoNoise(g.shape)) noises[caveNoiseName(path, g, 'b')] = { firstOctave: -6, amplitudes: [1, r6(g.roughness)] };
  if (g.frequency < 1) noises[caveNoiseName(path, g, 'm')] = { firstOctave: -6, amplitudes: [1] };
  return { density: fold('minecraft:max', guards), noises };
}
export const caveDensityCombine = (terms: unknown[]) => fold('minecraft:min', terms);

/** Campos do noise_router para aquíferos (mesmas escalas do Overworld, ruídos próprios da dimensão). */
export function aquiferRouter(ns: string, path: string, a: AquiferConfig): { router: Record<string, unknown>; noises: Record<string, unknown> } {
  const n = (s: string, ys: number) => ({ type: 'minecraft:noise', noise: `${ns}:${path}_aquifer_${s}`, xz_scale: 1, y_scale: ys });
  return {
    router: {
      barrier: mul(n('barrier', 0.5), r6(a.barrier)),
      fluid_level_floodedness: add(n('floodedness', 0.67), r6(a.floodedness)),
      fluid_level_spread: mul(n('spread', 0.7142857), r6(a.spread)),
      lava: a.lava ? n('lava', 1) : 0,
    },
    noises: {
      [`${path}_aquifer_barrier`]: { firstOctave: -3, amplitudes: [1] },
      [`${path}_aquifer_floodedness`]: { firstOctave: -7, amplitudes: [1] },
      [`${path}_aquifer_spread`]: { firstOctave: -5, amplitudes: [1] },
      ...(a.lava ? { [`${path}_aquifer_lava`]: { firstOctave: -1, amplitudes: [1] } } : {}),
    },
  };
}

/** Faixas de profundidade: [minDepth_i, minDepth_{i+1}) em unidades do parâmetro depth (última até 2). */
export function depthBands(list: readonly UndergroundBiome[]): { from: number; to: number; minDepth: number; biomes: UndergroundBiome[] }[] {
  const ds = [...new Set(list.map((b) => b.minDepth))].sort((a, b) => a - b);
  return ds.map((d, i) => ({ minDepth: d, from: r6(Math.min(2, d / DEPTH_SCALE)), to: i + 1 < ds.length ? r6(Math.min(2, ds[i + 1] / DEPTH_SCALE)) : 2, biomes: list.filter((b) => b.minDepth === d) }));
}

export function validateUnderground(p: { minY: number; height: number; caveGenerators: CaveGenerator[]; aquifer: AquiferConfig; undergroundBiomes: UndergroundBiome[] }, floating: boolean): string[] {
  const out: string[] = [], ids = new Set<string>(), maxY = p.minY + p.height;
  p.caveGenerators.forEach((g, i) => {
    const at = `Gerador ${i + 1} (${g.id})`;
    if (!/^[a-z0-9_]{1,32}$/.test(g.id) || ids.has(g.id)) out.push(`${at}: ID inválido ou repetido`);
    ids.add(g.id);
    if (!(CAVE_SHAPES as readonly string[]).includes(g.shape)) out.push(`${at}: forma inválida`);
    if (!(g.scale >= 8 && g.scale <= 1024)) out.push(`${at}: escala 8..1024`);
    if (!(g.verticalStretch >= 0.05 && g.verticalStretch <= 8)) out.push(`${at}: esticamento vertical 0.05..8`);
    if (!(g.opening > 0 && g.opening <= (g.shape === 'cheese' ? 1 : 0.5))) out.push(`${at}: abertura fora da faixa`);
    if (!(g.roughness >= 0 && g.roughness <= 1)) out.push(`${at}: intensidade 0..1`);
    if (!(g.frequency > 0 && g.frequency <= 1)) out.push(`${at}: frequência (0, 1]`);
    if (!Number.isInteger(g.minY) || !Number.isInteger(g.maxY) || g.minY > g.maxY || g.minY < p.minY + 8 || g.maxY >= maxY) out.push(`${at}: faixa Y em ${p.minY + 8}..${maxY - 1} (bedrock preservada), início ≤ fim`);
  });
  const a = p.aquifer;
  if (a.enabled && !(Math.abs(a.floodedness) <= 1 && a.spread >= 0 && a.spread <= 4 && a.barrier >= 0 && a.barrier <= 4)) out.push('Aquífero: inundação -1..1, espalhamento e barreira 0..4');
  if (p.undergroundBiomes.length && floating) out.push('Biomas subterrâneos exigem relevo por altura (não ilhas flutuantes).');
  p.undergroundBiomes.forEach((b, i) => {
    if (!isValidRL(b.biome)) out.push(`Bioma subterrâneo ${i + 1}: ID inválido "${b.biome}"`);
    if (!Number.isInteger(b.minDepth) || b.minDepth < 1 || b.minDepth > 256) out.push(`Bioma subterrâneo ${i + 1}: profundidade 1..256 blocos`);
    if (Math.abs(b.temperature) > 1 || Math.abs(b.humidity) > 1) out.push(`Bioma subterrâneo ${i + 1}: clima fora de -1..1`);
  });
  return out;
}

// ── Decoração de cavernas (VegetationDef kind 'cave') ──
export const CAVE_SURFACES = ['floor', 'ceiling', 'wall', 'submerged', 'volume'] as const;
export type CaveSurface = (typeof CAVE_SURFACES)[number];
export const CAVE_FORMS = ['patch', 'column', 'scatter', 'multiface', 'feature'] as const;
export type CaveForm = (typeof CAVE_FORMS)[number];
export const CAVE_STEPS = { local_modifications: 2, underground_decoration: 7, vegetal_decoration: 9 } as const;
export type CaveStep = keyof typeof CAVE_STEPS;
export interface Weighted { state: string; weight: number }
export interface CaveDecoSpec {
  surface: CaveSurface;
  form: CaveForm;
  step: CaveStep;
  /** Só abaixo de N blocos da superfície (surface_relative_threshold_filter OCEAN_FLOOR_WG); 0 = desligado. */
  belowSurface: number;
  /** patch: chão/teto convertido (vegetation_patch) + plantas por cima. */
  ground: Weighted[]; plants: Weighted[]; plantChance: number; radius: number; depth: number;
  /** column: block_column (cipós/pendentes no teto, colunas no chão). */
  body: Weighted[]; tip: Weighted[]; minLength: number; maxLength: number;
  /** scatter: random_patch + simple_block (canSurvive do bloco vale). */
  scatter: Weighted[]; tries: number; spread: number;
  /** multiface: glow_lichen/sculk_vein em chão/teto/paredes. */
  multiface: string; onFloor: boolean; onCeiling: boolean; onWall: boolean; spreadChance: number; placeOn: string[];
  /** feature: configured_feature existente (vanilla/mod) com o posicionamento daqui. */
  feature: string;
}
export const CAVE_DECO_DEFAULTS: CaveDecoSpec = {
  surface: 'floor', form: 'patch', step: 'vegetal_decoration', belowSurface: 8,
  ground: [{ state: 'minecraft:moss_block', weight: 1 }], plants: [{ state: 'minecraft:moss_carpet', weight: 3 }, { state: 'minecraft:short_grass', weight: 2 }], plantChance: 0.6, radius: 5, depth: 1,
  body: [{ state: 'minecraft:cave_vines_plant[berries=false]', weight: 4 }, { state: 'minecraft:cave_vines_plant[berries=true]', weight: 1 }], tip: [{ state: 'minecraft:cave_vines[berries=false]', weight: 3 }, { state: 'minecraft:cave_vines[berries=true]', weight: 1 }], minLength: 1, maxLength: 6,
  scatter: [{ state: 'minecraft:brown_mushroom', weight: 1 }], tries: 16, spread: 4,
  multiface: 'minecraft:glow_lichen', onFloor: false, onCeiling: true, onWall: true, spreadChance: 0.5, placeOn: ['minecraft:stone', 'minecraft:deepslate', 'minecraft:tuff'],
  feature: 'minecraft:dripstone_cluster',
};
export const caveDeco = (o: Partial<CaveDecoSpec>): CaveDecoSpec => ({ ...structuredClone(CAVE_DECO_DEFAULTS), ...o });

const stateJson = (s: string) => { const { id, properties } = parseBlockState(s); return properties ? { Name: id, Properties: properties } : { Name: id }; };
const provider = (ws: Weighted[]) => (ws.length === 1 ? { type: 'minecraft:simple_state_provider', state: stateJson(ws[0].state) } : { type: 'minecraft:weighted_state_provider', entries: ws.map((w) => ({ data: stateJson(w.state), weight: w.weight })) });
const AIR = { type: 'minecraft:matching_blocks', blocks: 'minecraft:air' };
const WATER = { type: 'minecraft:matching_fluids', fluids: 'minecraft:water' };
const uni = (a: number, b: number) => (a === b ? a : { type: 'minecraft:uniform', min_inclusive: a, max_inclusive: b });

export function validateCaveDeco(c: CaveDecoSpec | undefined, support: string[]): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  if (!c) return [{ field: 'cave', message: 'Configuração de caverna ausente.' }];
  const ws = (f: string, l: Weighted[], need = true) => { if (need && !l.length) e(`cave.${f}`, 'Pelo menos um bloco.'); l.forEach((w, i) => { if (!isValidBlockState(w.state)) e(`cave.${f}[${i}]`, `Blockstate inválido "${w.state}"`); if (!Number.isInteger(w.weight) || w.weight < 1 || w.weight > 1000) e(`cave.${f}[${i}]`, 'Peso 1..1000.'); }); };
  if (!(CAVE_SURFACES as readonly string[]).includes(c.surface)) e('cave.surface', 'Superfície inválida.');
  if (!(c.step in CAVE_STEPS)) e('cave.step', 'Etapa inválida.');
  if (!Number.isInteger(c.belowSurface) || c.belowSurface < 0 || c.belowSurface > 256) e('cave.belowSurface', 'Abaixo da superfície 0..256.');
  if (c.form === 'patch') {
    if (c.surface !== 'floor' && c.surface !== 'ceiling' && c.surface !== 'submerged') e('cave.surface', 'Manto (vegetation_patch) só em chão, teto ou submerso.');
    ws('ground', c.ground); ws('plants', c.plants, false);
    if (!(c.plantChance >= 0 && c.plantChance <= 1)) e('cave.plantChance', 'Chance 0..1.');
    if (!Number.isInteger(c.radius) || c.radius < 1 || c.radius > 16) e('cave.radius', 'Raio 1..16.');
    if (!Number.isInteger(c.depth) || c.depth < 1 || c.depth > 8) e('cave.depth', 'Espessura 1..8.');
    if (support.length && !support.some((s) => s.startsWith('#'))) e('support', 'vegetation_patch exige uma #tag de blocos substituíveis (ex.: #minecraft:moss_replaceable).');
  } else if (c.form === 'column') {
    if (c.surface !== 'floor' && c.surface !== 'ceiling' && c.surface !== 'submerged') e('cave.surface', 'Coluna só em chão, teto ou submersa.');
    ws('body', c.body, false); ws('tip', c.tip);
    if (!Number.isInteger(c.minLength) || !Number.isInteger(c.maxLength) || c.minLength < 1 || c.maxLength < c.minLength || c.maxLength > 64) e('cave.maxLength', 'Comprimento 1..64, mín ≤ máx.');
  } else if (c.form === 'scatter') {
    if (c.surface === 'wall' || c.surface === 'volume') e('cave.surface', 'Espalhado: chão, teto ou submerso (paredes exigem multiface).');
    ws('scatter', c.scatter);
    if (!Number.isInteger(c.tries) || c.tries < 1 || c.tries > 256) e('cave.tries', 'Tentativas 1..256.');
    if (!Number.isInteger(c.spread) || c.spread < 0 || c.spread > 16) e('cave.spread', 'Espalhamento 0..16.');
  } else if (c.form === 'multiface') {
    if (!isValidRL(c.multiface)) e('cave.multiface', 'Bloco multiface inválido.');
    if (!c.onFloor && !c.onCeiling && !c.onWall) e('cave.onWall', 'Escolha chão, teto e/ou parede.');
    if (!(c.spreadChance >= 0 && c.spreadChance <= 1)) e('cave.spreadChance', 'Chance 0..1.');
    if (!c.placeOn.length || c.placeOn.some((b) => !isValidRL(b))) e('cave.placeOn', 'Lista de blocos de apoio inválida.');
  } else if (c.form === 'feature') { if (!isValidRL(c.feature)) e('cave.feature', `configured_feature inválida "${c.feature}"`); }
  else e('cave.form', 'Forma inválida.');
  return out;
}

/** configured_feature (null quando reutiliza) + placement de uma decoração de caverna. */
export function caveDecoFeatures(c: CaveDecoSpec, o: { count: number; rarity: number; minY: number; maxY: number; support: string[] }): { configured: unknown | null; feature?: string; placement: unknown[] } {
  const blocks = o.support.filter((s) => !s.startsWith('#')), tags = o.support.filter((s) => s.startsWith('#'));
  const up = c.surface === 'ceiling', fluid = c.surface === 'submerged' ? WATER : AIR;
  const supportPred = (dy: number) => { const ps = [...(blocks.length ? [{ type: 'minecraft:matching_blocks', offset: [0, dy, 0], blocks }] : []), ...tags.map((t) => ({ type: 'minecraft:matching_blocks', offset: [0, dy, 0], blocks: t }))]; return ps.length ? (ps.length === 1 ? ps[0] : { type: 'minecraft:any_of', predicates: ps }) : null; };
  const pl: unknown[] = [];
  if (o.count !== 1) pl.push({ type: 'minecraft:count', count: o.count });
  if (o.rarity > 1) pl.push({ type: 'minecraft:rarity_filter', chance: o.rarity });
  pl.push({ type: 'minecraft:in_square' });
  pl.push({ type: 'minecraft:height_range', height: { type: 'minecraft:uniform', min_inclusive: { absolute: o.minY }, max_inclusive: { absolute: o.maxY } } });
  if (c.surface === 'floor' || c.surface === 'ceiling' || c.surface === 'submerged') {
    pl.push({ type: 'minecraft:environment_scan', direction_of_search: up ? 'up' : 'down', max_steps: 12, target_condition: { type: 'minecraft:solid' }, allowed_search_condition: fluid });
    pl.push({ type: 'minecraft:random_offset', xz_spread: 0, y_spread: up ? -1 : 1 });
    if (c.form !== 'patch') { const s = supportPred(up ? 1 : -1); if (s) pl.push({ type: 'minecraft:block_predicate_filter', predicate: s }); }
  }
  if (c.belowSurface > 0) pl.push({ type: 'minecraft:surface_relative_threshold_filter', heightmap: 'OCEAN_FLOOR_WG', max_inclusive: -c.belowSurface });
  pl.push({ type: 'minecraft:biome' });
  let configured: unknown | null = null;
  if (c.form === 'patch') configured = {
    type: c.surface === 'submerged' ? 'minecraft:waterlogged_vegetation_patch' : 'minecraft:vegetation_patch',
    config: {
      replaceable: tags[0] ?? '#minecraft:moss_replaceable', ground_state: provider(c.ground),
      vegetation_feature: { feature: { type: 'minecraft:simple_block', config: { to_place: provider(c.plants.length ? c.plants : [{ state: 'minecraft:air', weight: 1 }]) } }, placement: [] },
      surface: up ? 'ceiling' : 'floor', depth: c.depth, extra_bottom_block_chance: 0, vertical_range: 5,
      vegetation_chance: c.plants.length ? c.plantChance : 0, xz_radius: uni(Math.max(1, c.radius - 2), c.radius), extra_edge_column_chance: 0.3,
    },
  };
  else if (c.form === 'column') configured = {
    type: 'minecraft:block_column',
    config: {
      layers: [...(c.body.length && c.maxLength > 1 ? [{ height: uni(c.minLength - 1, c.maxLength - 1), provider: provider(c.body) }] : []), { height: 1, provider: provider(c.tip) }],
      direction: up ? 'down' : 'up', allowed_placement: fluid, prioritize_tip: true,
    },
  };
  else if (c.form === 'scatter') {
    const s = supportPred(up ? 1 : -1);
    configured = { type: 'minecraft:random_patch', config: { tries: c.tries, xz_spread: c.spread, y_spread: 2, feature: { feature: { type: 'minecraft:simple_block', config: { to_place: provider(c.scatter) } }, placement: [{ type: 'minecraft:block_predicate_filter', predicate: s ? { type: 'minecraft:all_of', predicates: [fluid, s] } : fluid }] } } };
  } else if (c.form === 'multiface') configured = {
    type: 'minecraft:multiface_growth',
    config: { block: c.multiface, search_range: 20, can_place_on_floor: c.onFloor, can_place_on_ceiling: c.onCeiling, can_place_on_wall: c.onWall, chance_of_spreading: c.spreadChance, can_be_placed_on: c.placeOn },
  };
  return c.form === 'feature' ? { configured: null, feature: c.feature, placement: pl } : { configured, placement: pl };
}

export function caveDecoBlocks(c: CaveDecoSpec): string[] {
  const ws = c.form === 'patch' ? [...c.ground, ...c.plants] : c.form === 'column' ? [...c.body, ...c.tip] : c.form === 'scatter' ? c.scatter : [];
  return [...ws.map((w) => w.state), ...(c.form === 'multiface' ? [c.multiface, ...c.placeOn] : [])];
}

// ── Presets ──
export const UNDERGROUND_PRESETS = ['lush', 'dripstone', 'flooded', 'crystal', 'dry'] as const;
export type UndergroundPresetKind = (typeof UNDERGROUND_PRESETS)[number];
export interface UndergroundPresetDeco { id: string; name: string; count: number; rarity: number; support: string[]; cave: CaveDecoSpec }
export interface UndergroundPreset {
  label: string; climate: [number, number];
  biomeEffects: Record<string, unknown>;
  generators: Omit<CaveGenerator, 'id' | 'minY' | 'maxY'>[];
  aquifer?: Partial<AquiferConfig>;
  decorations: UndergroundPresetDeco[];
}
const G = (shape: CaveShape, o: Partial<CaveGenerator> = {}) => ({ enabled: true, shape, ...CAVE_SHAPE_DEFAULTS[shape], ...o });
const W = (state: string, weight = 1): Weighted => ({ state, weight });
const STONE = ['#minecraft:base_stone_overworld'];
export const UNDERGROUND_PRESET_DATA: Record<UndergroundPresetKind, UndergroundPreset> = {
  lush: {
    label: 'Lush Cave', climate: [0.5, 0.5], biomeEffects: { fog_color: 12638463, sky_color: 8103167, water_color: 4159204, water_fog_color: 329011 },
    generators: [G('cheese'), G('spaghetti')],
    decorations: [
      { id: 'moss_floor', name: 'Musgo (chão)', count: 40, rarity: 1, support: ['#minecraft:moss_replaceable'], cave: caveDeco({ form: 'patch', surface: 'floor', ground: [W('minecraft:moss_block')], plants: [W('minecraft:moss_carpet', 25), W('minecraft:short_grass', 50), W('minecraft:azalea', 10), W('minecraft:flowering_azalea', 7)], plantChance: 0.8, radius: 6 }) },
      { id: 'moss_ceiling', name: 'Musgo (teto)', count: 20, rarity: 1, support: ['#minecraft:moss_replaceable'], cave: caveDeco({ form: 'patch', surface: 'ceiling', ground: [W('minecraft:moss_block')], plants: [], radius: 5 }) },
      { id: 'vines', name: 'Cipós + glow berries', count: 60, rarity: 1, support: [], cave: caveDeco({ form: 'column', surface: 'ceiling', maxLength: 8 }) },
      { id: 'roots', name: 'Raízes pendentes', count: 12, rarity: 1, support: [], cave: caveDeco({ form: 'scatter', surface: 'ceiling', scatter: [W('minecraft:hanging_roots')], tries: 20 }) },
      { id: 'spore', name: 'Spore blossom', count: 8, rarity: 1, support: [], cave: caveDeco({ form: 'feature', surface: 'ceiling', feature: 'minecraft:spore_blossom' }) },
    ],
  },
  dripstone: {
    label: 'Dripstone Cave', climate: [-0.5, -0.5], biomeEffects: { fog_color: 12638463, sky_color: 7907327, water_color: 4159204, water_fog_color: 329011 },
    generators: [G('cheese', { scale: 128, opening: 0.26 }), G('fissure')],
    decorations: [
      { id: 'cluster', name: 'Dripstone cluster', count: 40, rarity: 1, support: [], cave: caveDeco({ form: 'feature', surface: 'volume', step: 'local_modifications', feature: 'minecraft:dripstone_cluster' }) },
      { id: 'large', name: 'Dripstone grande', count: 8, rarity: 1, support: [], cave: caveDeco({ form: 'feature', surface: 'volume', step: 'local_modifications', feature: 'minecraft:large_dripstone' }) },
      { id: 'pointed', name: 'Espeleotemas', count: 80, rarity: 1, support: [], cave: caveDeco({ form: 'feature', surface: 'volume', step: 'vegetal_decoration', feature: 'minecraft:pointed_dripstone' }) },
      { id: 'floor', name: 'Chão de dripstone', count: 20, rarity: 1, support: STONE, cave: caveDeco({ form: 'patch', surface: 'floor', ground: [W('minecraft:dripstone_block')], plants: [], radius: 5, depth: 2 }) },
    ],
  },
  flooded: {
    label: 'Flooded Cave', climate: [-0.5, 0.5], biomeEffects: { fog_color: 12638463, sky_color: 7907327, water_color: 3750089, water_fog_color: 329011 },
    generators: [G('cheese', { opening: 0.25 }), G('spaghetti', { opening: 0.09 })],
    aquifer: { enabled: true, floodedness: 0.5, spread: 1, barrier: 1 },
    decorations: [
      { id: 'bed', name: 'Leito submerso', count: 40, rarity: 1, support: STONE, cave: caveDeco({ form: 'patch', surface: 'submerged', ground: [W('minecraft:clay', 2), W('minecraft:gravel', 1)], plants: [W('minecraft:seagrass')], plantChance: 0.4, radius: 5 }) },
      { id: 'lichen', name: 'Líquen', count: 40, rarity: 1, support: [], cave: caveDeco({ form: 'multiface', surface: 'wall', step: 'underground_decoration' }) },
    ],
  },
  crystal: {
    label: 'Crystal Cave', climate: [0.5, -0.5], biomeEffects: { fog_color: 10518688, sky_color: 7907327, water_color: 4159204, water_fog_color: 329011 },
    generators: [G('cheese', { scale: 64, opening: 0.2 }), G('tunnel')],
    decorations: [
      { id: 'geode', name: 'Geodo de ametista', count: 1, rarity: 4, support: [], cave: caveDeco({ form: 'feature', surface: 'volume', step: 'local_modifications', feature: 'minecraft:amethyst_geode', belowSurface: 0 }) },
      { id: 'calcite', name: 'Chão de calcita + cristais', count: 30, rarity: 1, support: STONE, cave: caveDeco({ form: 'patch', surface: 'floor', ground: [W('minecraft:calcite', 3), W('minecraft:amethyst_block', 1)], plants: [W('minecraft:small_amethyst_bud', 3), W('minecraft:medium_amethyst_bud', 2), W('minecraft:large_amethyst_bud', 1), W('minecraft:amethyst_cluster', 1)], plantChance: 0.3, radius: 4 }) },
      { id: 'lichen', name: 'Líquen nas paredes', count: 60, rarity: 1, support: [], cave: caveDeco({ form: 'multiface', surface: 'wall', step: 'underground_decoration', placeOn: ['minecraft:stone', 'minecraft:deepslate', 'minecraft:calcite', 'minecraft:amethyst_block', 'minecraft:tuff'] }) },
    ],
  },
  dry: {
    label: 'Dry Cave', climate: [0, 0], biomeEffects: { fog_color: 14467965, sky_color: 7907327, water_color: 4159204, water_fog_color: 329011 },
    generators: [G('cheese', { opening: 0.28, roughness: 0.8 }), G('fissure', { frequency: 0.8 })],
    aquifer: { enabled: true, floodedness: -0.8, spread: 0.5, barrier: 1 },
    decorations: [
      { id: 'gravel', name: 'Chão seco', count: 30, rarity: 1, support: STONE, cave: caveDeco({ form: 'patch', surface: 'floor', ground: [W('minecraft:gravel', 2), W('minecraft:coarse_dirt', 1)], plants: [W('minecraft:dead_bush')], plantChance: 0.15, radius: 5 }) },
      { id: 'webs', name: 'Teias no teto', count: 6, rarity: 1, support: [], cave: caveDeco({ form: 'scatter', surface: 'ceiling', scatter: [W('minecraft:cobweb')], tries: 6, spread: 3 }) },
      { id: 'mushrooms', name: 'Cogumelos', count: 4, rarity: 1, support: [], cave: caveDeco({ form: 'scatter', surface: 'floor', scatter: [W('minecraft:brown_mushroom', 2), W('minecraft:red_mushroom', 1)] }) },
    ],
  },
};
