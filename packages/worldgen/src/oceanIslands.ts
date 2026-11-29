import { Fbm2D } from './noise';
import { blockIdOf, isValidBlockState, isValidRL, parseBlockState, parseRL } from './resourceLocation';
import { sampleGrid, type SampleRequest, type TerrainSample } from './sample';

export const OCEAN_ISLANDS_PRESET = 'worldforge:ocean_islands';
export const OCEAN_ISLANDS_PRESET_VERSION = 1;

export interface OceanIslandsParams {
  /** Seed do preview local e seed recomendada do mundo de teste (1.21.1 usa a seed do mundo). */
  seed: string;
  seaLevel: number;
  minY: number;
  height: number;
  /** Tamanho típico das ilhas em blocos (escala horizontal do ruído). */
  islandScale: number;
  /** Limiar de distribuição: maior = menos ilhas. Faixa útil -0.6..0.8. */
  islandThreshold: number;
  /** Amplitude vertical do relevo em blocos. */
  islandHeight: number;
  /** Profundidade máxima do oceano abaixo do nível do mar. */
  oceanDepth: number;
  beachHeight: number;
  subsurfaceDepth: number;
  surfaceBlock: string;
  subsurfaceBlock: string;
  stoneBlock: string;
  beachBlock: string;
  seabedBlock: string;
  fluidBlock: string;
  oceanBiome: string;
  islandBiome: string;
}

export const OCEAN_ISLANDS_DEFAULTS: Readonly<OceanIslandsParams> = Object.freeze({
  seed: '1337',
  seaLevel: 63,
  minY: -64,
  height: 384,
  islandScale: 192,
  islandThreshold: 0.25,
  islandHeight: 48,
  oceanDepth: 28,
  beachHeight: 2,
  subsurfaceDepth: 3,
  surfaceBlock: 'minecraft:grass_block',
  subsurfaceBlock: 'minecraft:dirt',
  stoneBlock: 'minecraft:stone',
  beachBlock: 'minecraft:sand',
  seabedBlock: 'minecraft:gravel',
  fluidBlock: 'minecraft:water',
  oceanBiome: 'minecraft:ocean',
  islandBiome: 'minecraft:plains',
});

/** Amplitudes do ruído exportado e do preview (mesma forma, implementação diferente). */
export const ISLAND_NOISE = { firstOctave: -6, amplitudes: [1, 1, 0.5, 0.25] } as const;

export interface ParamIssue { field: keyof OceanIslandsParams | 'id'; message: string }

const BLOCK_FIELDS = ['surfaceBlock', 'subsurfaceBlock', 'stoneBlock', 'beachBlock', 'seabedBlock', 'fluidBlock'] as const;
const BIOME_FIELDS = ['oceanBiome', 'islandBiome'] as const;

export function validateOceanIslands(p: OceanIslandsParams): ParamIssue[] {
  const out: ParamIssue[] = [];
  if (!/^-?\d{1,19}$/.test(p.seed)) out.push({ field: 'seed', message: 'Seed deve ser um inteiro (long).' });
  if (p.minY % 16 !== 0 || p.minY < -2032) out.push({ field: 'minY', message: 'minY deve ser múltiplo de 16 e ≥ -2032.' });
  if (p.height % 16 !== 0 || p.height < 16 || p.minY + p.height > 2032) out.push({ field: 'height', message: 'height deve ser múltiplo de 16 e minY+height ≤ 2032.' });
  if (p.seaLevel <= p.minY || p.seaLevel >= p.minY + p.height) out.push({ field: 'seaLevel', message: 'Nível do mar fora da altura da dimensão.' });
  if (p.islandScale < 16 || p.islandScale > 4096) out.push({ field: 'islandScale', message: 'Escala entre 16 e 4096.' });
  if (p.islandThreshold < -1 || p.islandThreshold > 1) out.push({ field: 'islandThreshold', message: 'Limiar entre -1 e 1.' });
  if (p.islandHeight < 1 || p.islandHeight > 512) out.push({ field: 'islandHeight', message: 'Amplitude entre 1 e 512.' });
  if (p.oceanDepth < 1 || p.seaLevel - p.oceanDepth <= p.minY + 5) out.push({ field: 'oceanDepth', message: 'Fundo do oceano abaixo da camada de bedrock.' });
  if (p.subsurfaceDepth < 0 || p.subsurfaceDepth > 32) out.push({ field: 'subsurfaceDepth', message: 'Profundidade de subsuperfície 0..32.' });
  for (const f of BLOCK_FIELDS) if (!isValidBlockState(p[f])) out.push({ field: f, message: `Blockstate inválido: "${p[f]}"` });
  for (const f of BIOME_FIELDS) if (!isValidRL(p[f])) out.push({ field: f, message: `ID inválido: "${p[f]}"` });
  return out;
}

/** Blocos e biomas que o worldgen exportado referencia (para checagem contra registries reais). */
export function referencedIds(p: OceanIslandsParams): { blocks: string[]; biomes: string[] } {
  return { blocks: [...new Set(BLOCK_FIELDS.map((f) => blockIdOf(p[f])).concat('minecraft:bedrock'))], biomes: [...new Set(BIOME_FIELDS.map((f) => p[f]))] };
}

/** BlockState JSON; propriedades digitadas ("mod:x[axis=y]") são preservadas verbatim. */
const state = (s: string) => {
  const { id, properties } = parseBlockState(s);
  if (properties) return { Name: id, Properties: properties };
  return id === 'minecraft:water' || id === 'minecraft:lava' ? { Name: id, Properties: { level: '0' } } : { Name: id };
};
const block = (s: string) => ({ type: 'minecraft:block', result_state: state(s) });
const cond = (if_true: unknown, then_run: unknown) => ({ type: 'minecraft:condition', if_true, then_run });

/**
 * Gera os recursos de worldgen 1.21.1 do preset. Retorna mapa caminho → JSON, em ordem determinística.
 * Densidade: d = (H0 - y) + A·n(x,z), com piso em (seaLevel - oceanDepth). Superfície em y ≈ seaLevel + A·(n - limiar).
 */
export function generateOceanIslands(dimensionId: string, p: OceanIslandsParams): Record<string, unknown> {
  const { namespace: ns, path } = parseRL(dimensionId);
  const id = `${ns}:${path}`;
  const noiseId = `${ns}:${path}_islands`;
  const maxY = p.minY + p.height;
  const h0 = p.seaLevel - p.islandHeight * p.islandThreshold + 0.5;
  const floor = p.seaLevel - p.oceanDepth + 0.5;
  const islandNoise = {
    type: 'minecraft:cache_2d',
    argument: { type: 'minecraft:noise', noise: noiseId, xz_scale: round6(64 / p.islandScale), y_scale: 0 },
  };
  const grad = (c: number) => ({ type: 'minecraft:y_clamped_gradient', from_y: p.minY, to_y: maxY, from_value: round6(c - p.minY), to_value: round6(c - maxY) });
  const finalDensity = {
    type: 'minecraft:max',
    argument1: { type: 'minecraft:add', argument1: grad(h0), argument2: { type: 'minecraft:mul', argument1: islandNoise, argument2: p.islandHeight } },
    argument2: grad(floor),
  };
  const aboveWater = (addStone: boolean) => ({ type: 'minecraft:water', offset: -1, surface_depth_multiplier: 0, add_stone_depth: addStone });
  const aboveBeach = (addStone: boolean) => ({ type: 'minecraft:y_above', anchor: { absolute: p.seaLevel + p.beachHeight }, surface_depth_multiplier: 0, add_stone_depth: addStone });
  const depth = (offset: number) => ({ type: 'minecraft:stone_depth', offset, add_surface_depth: false, secondary_depth_range: 0, surface_type: 'floor' });
  const layer = (topBlock: string, addStone: boolean) => ({
    type: 'minecraft:sequence',
    sequence: [
      cond(aboveWater(addStone), { type: 'minecraft:sequence', sequence: [cond(aboveBeach(addStone), block(topBlock)), block(p.beachBlock)] }),
      block(p.seabedBlock),
    ],
  });
  const surfaceRule = {
    type: 'minecraft:sequence',
    sequence: [
      cond({ type: 'minecraft:vertical_gradient', random_name: 'minecraft:bedrock_floor', true_at_and_below: { above_bottom: 0 }, false_at_and_above: { above_bottom: 5 } }, block('minecraft:bedrock')),
      cond(depth(0), layer(p.surfaceBlock, false)),
      ...(p.subsurfaceDepth > 0 ? [cond(depth(p.subsurfaceDepth), layer(p.subsurfaceBlock, true))] : []),
    ],
  };
  const zero = 0;
  const noiseSettings = {
    sea_level: p.seaLevel,
    disable_mob_generation: false,
    aquifers_enabled: false,
    ore_veins_enabled: false,
    legacy_random_source: false,
    default_block: state(p.stoneBlock),
    default_fluid: state(p.fluidBlock),
    noise: { min_y: p.minY, height: p.height, size_horizontal: 1, size_vertical: 2 },
    noise_router: {
      barrier: zero, fluid_level_floodedness: zero, fluid_level_spread: zero, lava: zero,
      temperature: zero, vegetation: zero, continents: islandNoise, erosion: zero, depth: zero, ridges: zero,
      initial_density_without_jaggedness: finalDensity, final_density: finalDensity,
      vein_toggle: zero, vein_ridged: zero, vein_gap: zero,
    },
    spawn_target: [],
    surface_rule: surfaceRule,
  };
  const climate = (c: [number, number]) => ({ temperature: [-1, 1], humidity: [-1, 1], continentalness: c, erosion: [-1, 1], weirdness: [-1, 1], depth: 0, offset: 0 });
  const t = round6(p.islandThreshold);
  const dimension = {
    type: id,
    generator: {
      type: 'minecraft:noise',
      settings: id,
      biome_source: {
        type: 'minecraft:multi_noise',
        biomes: [
          { biome: p.oceanBiome, parameters: climate([-2, t]) },
          { biome: p.islandBiome, parameters: climate([t, 2]) },
        ],
      },
    },
  };
  const dimensionType = {
    ultrawarm: false, natural: true, coordinate_scale: 1.0, has_skylight: true, has_ceiling: false, ambient_light: 0.0,
    monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 }, monster_spawn_block_light_limit: 0,
    piglin_safe: false, bed_works: true, respawn_anchor_works: false, has_raids: true,
    logical_height: p.height, min_y: p.minY, height: p.height,
    infiniburn: '#minecraft:infiniburn_overworld', effects: 'minecraft:overworld',
  };
  return {
    [`data/${ns}/dimension/${path}.json`]: dimension,
    [`data/${ns}/dimension_type/${path}.json`]: dimensionType,
    [`data/${ns}/worldgen/noise/${path}_islands.json`]: { firstOctave: ISLAND_NOISE.firstOctave, amplitudes: [...ISLAND_NOISE.amplitudes] },
    [`data/${ns}/worldgen/noise_settings/${path}.json`]: noiseSettings,
  };
}

function round6(v: number) { return Math.round(v * 1e6) / 1e6; }

/** Preview local APROXIMADO (mesma fórmula de densidade, ruído diferente do NormalNoise nativo). */
export function previewOceanIslands(dimensionId: string, p: OceanIslandsParams, req: SampleRequest): TerrainSample {
  const g = sampleGrid(req);
  const fbm = new Fbm2D(p.seed, ISLAND_NOISE.amplitudes);
  const freq = 1 / p.islandScale;
  const maxY = p.minY + p.height - 1;
  const floorY = p.seaLevel - p.oceanDepth;
  const surfacePalette = [p.surfaceBlock, p.beachBlock, p.seabedBlock].map(blockIdOf);
  const biomePalette = [p.oceanBiome, p.islandBiome];
  const n = g.width * g.depth;
  const heights = new Array<number>(n), water = new Array<number>(n), biomes = new Array<number>(n), surface = new Array<number>(n);
  for (let j = 0; j < g.depth; j++) {
    for (let i = 0; i < g.width; i++) {
      const x = g.originX + i * g.step, z = g.originZ + j * g.step;
      const v = fbm.sample(x, z, freq);
      const top = Math.min(maxY, Math.max(floorY, Math.floor(p.seaLevel + p.islandHeight * (v - p.islandThreshold))));
      const k = j * g.width + i;
      heights[k] = top;
      water[k] = top < p.seaLevel ? 1 : 0;
      biomes[k] = v >= p.islandThreshold ? 1 : 0;
      surface[k] = water[k] ? 2 : top >= p.seaLevel + p.beachHeight ? 0 : 1;
    }
  }
  return { source: 'approximate', dimension: dimensionId, ...g, seaLevel: p.seaLevel, heights, water, biomePalette, biomes, surfacePalette, surface };
}
