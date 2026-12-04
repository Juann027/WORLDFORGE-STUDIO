import { Fbm2D } from './noise';
import { AQUIFER_DEFAULTS, DEPTH_SCALE, aquiferRouter, caveDensity, caveDensityCombine, depthBands, validateUnderground, type AquiferConfig, type CaveGenerator, type UndergroundBiome } from './underground';
import { ReliefApprox, reliefDensity, validateRelief, type ReliefModifier } from './relief';
import { CLIMATE_DEFAULTS, CLIMATE_NOISE_AXES, CLIMATE_NOISE_DEF, ClimateApprox, EXPLICIT_PRIORITY, ROUTER_FIELD, climateAxisDensity, nearestRow, validateClimate, type AdvancedClimate, type ClimateIntervals, type MultiNoiseRow } from './climate';
import { buildDimensionType, validateDimensionTypeJson } from './dimensionType';
import { blockIdOf, isValidBlockState, isValidRL, parseBlockState, parseRL } from './resourceLocation';
import { composeComponents, TERRAIN_COMPONENT_KINDS, COMBINE_OPS, type TerrainComponent } from './density';
import { surfaceRuleBlocks } from './surfaceRules';
import { sampleGrid, type SampleRequest, type TerrainSample } from './sample';

/**
 * Motor de terreno compartilhado pelos presets. Todos usam o mesmo conjunto de parâmetros (TerrainParams);
 * cada preset muda só a FORMA da densidade e os valores padrão. Saída: JSON de worldgen 1.21.1.
 */
export const TERRAIN_PRESET_TYPES = ['worldforge:ocean_islands', 'worldforge:continents', 'worldforge:mountains', 'worldforge:flat', 'worldforge:floating_islands'] as const;
export type TerrainPresetType = (typeof TERRAIN_PRESET_TYPES)[number];
export const TERRAIN_PRESET_VERSION = 1;

/**
 * Camada de material personalizada. Precedência determinística (primeira regra que casa vence):
 * bedrock > praia/fundo do oceano > camadas na ordem da lista > superfície/subsuperfície > camada profunda > default_block.
 * 'surface' = profundidade relativa ao terreno (acompanha o relevo); 'absolute' = intervalo de Y (estratos reais).
 */
export interface MaterialLayer {
  /** ID estável (a-z 0-9 _ -), único na dimensão. */
  id: string;
  name: string;
  block: string;
  enabled: boolean;
  mode: 'surface' | 'absolute';
  /** Modo surface: blocos abaixo da superfície onde começa (0 = bloco do topo) e espessura. */
  offset: number;
  thickness: number;
  /** Modo absolute: intervalo de Y inclusivo. */
  fromY: number;
  toY: number;
  /** 0.4.2 — condições procedurais combinadas por AND (opcional; ausente/vazio = comportamento 0.4.1). */
  conditions?: LayerCondition[];
  /** 0.4.2 — vários materiais por faixa de ruído; `block` é o fallback quando nenhuma faixa casa. */
  mix?: LayerMix;
}

/**
 * Condições = surface rules nativas do 1.21.1: y_above, biome, noise_threshold, steep, temperature (frio o bastante para nevar).
 * Umidade/continentalidade/erosão e inclinação em graus NÃO existem como surface rule vanilla (exigiriam Java): indisponíveis.
 */
export const LAYER_CONDITION_TYPES = ['y_range', 'biome', 'noise', 'steep', 'cold'] as const;
export type LayerConditionType = (typeof LAYER_CONDITION_TYPES)[number];
export const UNAVAILABLE_CONDITIONS: readonly { id: string; label: string; reason: string }[] = [
  { id: 'humidity', label: 'Umidade/precipitação', reason: 'Sem surface rule vanilla; use a condição de bioma.' },
  { id: 'continentalness', label: 'Continentalidade/erosão', reason: 'Parâmetros climáticos não são expostos às surface rules no 1.21.1.' },
  { id: 'slope_degrees', label: 'Inclinação em graus', reason: 'Vanilla só tem "steep" (encosta íngreme, limiar fixo).' },
];
export interface LayerCondition {
  /** ID estável dentro da camada (nomeia o arquivo de ruído). */
  id: string;
  type: LayerConditionType;
  /** Inverte a condição (minecraft:not). */
  negate?: boolean;
  fromY?: number; toY?: number;
  biomes?: string[];
  /** Ruído: tamanho típico das manchas em blocos (potência de 2 → firstOctave) e faixa de valor aceita. */
  scale?: number; min?: number; max?: number;
}
export interface LayerMaterial { block: string; min: number; max: number }
export interface LayerMix { scale: number; materials: LayerMaterial[] }
export const NOISE_SCALES = [4, 8, 16, 32, 64, 128, 256, 512, 1024] as const;
const LAYER_NOISE_AMPLITUDES = [1, 1, 0.5] as const;
/** firstOctave do ruído de camada: frequência base = 2^firstOctave ≈ 1/escala. */
const octaveOf = (scale: number) => -Math.round(Math.log2(scale));
const layerNoiseName = (dimPath: string, layerId: string, part: string) => `${dimPath}_${layerId}_${part}`.replace(/-/g, '_');
/** Ruídos que uma camada ativa precisa: [sufixo do arquivo, escala]. */
function layerNoises(l: MaterialLayer): [string, number][] {
  const out: [string, number][] = [];
  for (const c of l.conditions ?? []) if (c.type === 'noise') out.push([c.id, c.scale ?? 64]);
  if (l.mix?.materials.length) out.push(['mix', l.mix.scale]);
  return out;
}

/** Bioma extra posicionado num ponto climático (temperatura × umidade, -1..1) de uma zona do terreno. */
export interface ClimateBiome {
  biome: string; zone: 'ocean' | 'land'; temperature: number; humidity: number;
  /** 0.8.3 (clima avançado ligado): faixas explícitas do multi_noise; ausentes = livre (continentalidade = zona, depth = superfície). */
  intervals?: ClimateIntervals;
}

export interface TerrainParams {
  /** Seed do preview local e seed recomendada do mundo de teste (1.21.1 usa a seed do mundo). */
  seed: string;
  seaLevel: number;
  minY: number;
  height: number;
  /** Frequência espacial: tamanho típico das formas em blocos (escala horizontal do ruído). */
  islandScale: number;
  /** Limiar de distribuição: maior = menos terra. Faixa útil -0.6..0.8. */
  islandThreshold: number;
  /** Amplitude vertical do relevo em blocos (0 = plano, só no preset flat). */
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
  /** Deslocamento da altitude base em relação ao nível do mar (blocos). */
  baseHeight: number;
  /** Camada profunda (ex.: deepslate) abaixo de deepLevel; '' = desligada. */
  deepBlock: string;
  deepLevel: number;
  /** Cavernas de ruído 3D ("espaguete" simples). */
  caves: boolean;
  caveScale: number;
  /** Abertura das cavernas: |ruído| < limiar vira ar. 0.02..0.3. */
  caveThreshold: number;
  /** Ilhas flutuantes: Y do centro da faixa e meia-espessura. */
  floatingAltitude: number;
  floatingThickness: number;
  /** Biomas extras distribuídos por clima; vazio = um bioma por zona (sem ruído de clima). */
  extraBiomes: ClimateBiome[];
  climateScale: number;
  /** Bioma de transição entre oceano e terra (ex.: praia); '' = transição direta. */
  transitionBiome: string;
  /** Largura da transição em unidades de ruído (≈ transitionWidth·amplitude blocos). */
  transitionWidth: number;
  /** Camadas personalizadas; vazia (ou todas desligadas) = regras de superfície anteriores, byte a byte. */
  layers: MaterialLayer[];
  /** 0.8.2: geradores de cavernas combináveis (vazio + caves=false = saída anterior byte a byte). */
  caveGenerators: CaveGenerator[];
  /** 0.8.2: aquíferos (noise router barrier/floodedness/spread/lava). */
  aquifer: AquiferConfig;
  /** 0.8.2: biomas subterrâneos por profundidade abaixo da superfície gerada + clima. */
  undergroundBiomes: UndergroundBiome[];
  /** 0.8.3: modificadores de relevo ordenáveis (vazio = relevo do preset, byte a byte). */
  relief: ReliefModifier[];
  /** 0.8.3: clima avançado do noise_router/multi_noise (desligado = legado). */
  climate: AdvancedClimate;
  /** 0.8.4: overrides do dimension_type (chaves JSON; vazio = legado byte a byte; min_y/height sempre do terreno). */
  dimensionType: Record<string, unknown>;
  /** 1.3: componentes de terreno compostos sobre o relevo do preset (solo + ilhas + faixas…); vazio = byte a byte. */
  components: TerrainComponent[];
  /** 1.3: surface rules nativas extras (após a bedrock, antes das regras do preset); vazio = byte a byte. */
  surfaceRules: unknown[];
}

const COMMON: Readonly<TerrainParams> = Object.freeze({
  seed: '1337', seaLevel: 63, minY: -64, height: 384,
  islandScale: 192, islandThreshold: 0.25, islandHeight: 48, oceanDepth: 28, beachHeight: 2, subsurfaceDepth: 3,
  surfaceBlock: 'minecraft:grass_block', subsurfaceBlock: 'minecraft:dirt', stoneBlock: 'minecraft:stone',
  beachBlock: 'minecraft:sand', seabedBlock: 'minecraft:gravel', fluidBlock: 'minecraft:water',
  oceanBiome: 'minecraft:ocean', islandBiome: 'minecraft:plains',
  baseHeight: 0, deepBlock: '', deepLevel: 0, caves: false, caveScale: 64, caveThreshold: 0.08,
  floatingAltitude: 160, floatingThickness: 40,
  extraBiomes: [], climateScale: 768, transitionBiome: '', transitionWidth: 0.04, layers: [],
  caveGenerators: [], aquifer: { ...AQUIFER_DEFAULTS }, undergroundBiomes: [],
  relief: [], climate: structuredClone(CLIMATE_DEFAULTS), dimensionType: {}, components: [], surfaceRules: [],
});

type Shape = 'heightmap' | 'ridged' | 'floating';
export interface TerrainPresetInfo {
  type: TerrainPresetType; label: string; shape: Shape; hasOcean: boolean;
  /** Sufixo do arquivo de ruído principal (ocean_islands mantém "_islands" por compatibilidade). */
  noiseSuffix: string;
  noise: { firstOctave: number; amplitudes: readonly number[] };
  defaults: Readonly<TerrainParams>;
  /** Parâmetros que o preset ignora (a UI esconde). */
  unused: readonly (keyof TerrainParams)[];
}

const preset = (type: TerrainPresetType, label: string, shape: Shape, hasOcean: boolean, noise: TerrainPresetInfo['noise'], over: Partial<TerrainParams>, unused: (keyof TerrainParams)[] = [], noiseSuffix = 'terrain'): TerrainPresetInfo =>
  ({ type, label, shape, hasOcean, noise, noiseSuffix, defaults: Object.freeze({ ...COMMON, ...over }), unused });

const FLOAT_UNUSED: (keyof TerrainParams)[] = ['oceanDepth', 'beachHeight', 'beachBlock', 'seabedBlock', 'oceanBiome', 'baseHeight', 'transitionBiome', 'transitionWidth'];
export const TERRAIN_PRESETS: Readonly<Record<TerrainPresetType, TerrainPresetInfo>> = Object.freeze({
  'worldforge:ocean_islands': preset('worldforge:ocean_islands', 'Ilhas oceânicas', 'heightmap', true, { firstOctave: -6, amplitudes: [1, 1, 0.5, 0.25] }, {}, ['floatingAltitude', 'floatingThickness'], 'islands'),
  'worldforge:continents': preset('worldforge:continents', 'Continentes', 'heightmap', true, { firstOctave: -6, amplitudes: [1, 1, 1, 0.5, 0.25, 0.125] },
    { islandScale: 1536, islandThreshold: -0.05, islandHeight: 64, oceanDepth: 36, deepBlock: 'minecraft:deepslate', islandBiome: 'minecraft:forest' }, ['floatingAltitude', 'floatingThickness']),
  'worldforge:mountains': preset('worldforge:mountains', 'Montanhoso', 'ridged', true, { firstOctave: -6, amplitudes: [1, 0.5, 0.5, 0.25] },
    { islandScale: 384, islandThreshold: 0.1, islandHeight: 120, oceanDepth: 20, subsurfaceDepth: 1, deepBlock: 'minecraft:deepslate', islandBiome: 'minecraft:windswept_hills', oceanBiome: 'minecraft:river' }, ['floatingAltitude', 'floatingThickness']),
  'worldforge:flat': preset('worldforge:flat', 'Plano', 'heightmap', false, { firstOctave: -6, amplitudes: [1, 0.5] },
    { islandScale: 256, islandThreshold: 0, islandHeight: 0, baseHeight: 1, beachHeight: 0 }, ['oceanDepth', 'beachHeight', 'beachBlock', 'seabedBlock', 'oceanBiome', 'islandThreshold', 'transitionBiome', 'transitionWidth', 'floatingAltitude', 'floatingThickness']),
  'worldforge:floating_islands': preset('worldforge:floating_islands', 'Ilhas flutuantes', 'floating', false, { firstOctave: -6, amplitudes: [1, 1, 0.5] },
    { seaLevel: -64, islandScale: 128, islandThreshold: 0.12, islandHeight: 1, fluidBlock: 'minecraft:water', islandBiome: 'minecraft:meadow' }, FLOAT_UNUSED),
});

export const isTerrainPreset = (t: unknown): t is TerrainPresetType => typeof t === 'string' && (TERRAIN_PRESET_TYPES as readonly string[]).includes(t);
export const terrainDefaults = (t: TerrainPresetType): TerrainParams => structuredClone(TERRAIN_PRESETS[t].defaults) as TerrainParams;

export interface TerrainIssue { field: keyof TerrainParams | 'id'; message: string }

export const TERRAIN_BLOCK_FIELDS = ['surfaceBlock', 'subsurfaceBlock', 'stoneBlock', 'beachBlock', 'seabedBlock', 'fluidBlock', 'deepBlock'] as const;

export function validateTerrain(type: TerrainPresetType, p: TerrainParams): TerrainIssue[] {
  const info = TERRAIN_PRESETS[type];
  const used = (k: keyof TerrainParams) => !info.unused.includes(k);
  const out: TerrainIssue[] = [];
  if (!/^-?\d{1,19}$/.test(p.seed)) out.push({ field: 'seed', message: 'Seed deve ser um inteiro (long).' });
  if (p.minY % 16 !== 0 || p.minY < -2032) out.push({ field: 'minY', message: 'minY deve ser múltiplo de 16 e ≥ -2032.' });
  if (p.height % 16 !== 0 || p.height < 16 || p.minY + p.height > 2032) out.push({ field: 'height', message: 'height deve ser múltiplo de 16 e minY+height ≤ 2032.' });
  const seaMin = info.shape === 'floating' ? p.minY : p.minY + 1;
  if (p.seaLevel < seaMin || p.seaLevel >= p.minY + p.height) out.push({ field: 'seaLevel', message: 'Nível do mar fora da altura da dimensão.' });
  if (p.islandScale < 16 || p.islandScale > 8192) out.push({ field: 'islandScale', message: 'Escala entre 16 e 8192.' });
  if (p.islandThreshold < -1 || p.islandThreshold > 1) out.push({ field: 'islandThreshold', message: 'Limiar entre -1 e 1.' });
  if (p.islandHeight < (type === 'worldforge:flat' ? 0 : 1) || p.islandHeight > 512) out.push({ field: 'islandHeight', message: 'Amplitude entre 1 e 512 (0 só no plano).' });
  if (used('oceanDepth') && (p.oceanDepth < 1 || p.seaLevel - p.oceanDepth <= p.minY + 5)) out.push({ field: 'oceanDepth', message: 'Fundo do oceano abaixo da camada de bedrock.' });
  if (Math.abs(p.baseHeight) > 512) out.push({ field: 'baseHeight', message: 'Altitude base entre -512 e 512.' });
  if (type === 'worldforge:flat' && p.seaLevel + p.baseHeight - p.islandHeight <= p.minY + 5) out.push({ field: 'baseHeight', message: 'Terreno plano abaixo da camada de bedrock.' });
  if (p.subsurfaceDepth < 0 || p.subsurfaceDepth > 32) out.push({ field: 'subsurfaceDepth', message: 'Profundidade de subsuperfície 0..32.' });
  if (p.caveScale < 8 || p.caveScale > 1024) out.push({ field: 'caveScale', message: 'Escala das cavernas entre 8 e 1024.' });
  if (p.caveThreshold < 0.005 || p.caveThreshold > 0.5) out.push({ field: 'caveThreshold', message: 'Abertura das cavernas entre 0.005 e 0.5.' });
  if (info.shape === 'floating' && (p.floatingThickness < 4 || p.floatingAltitude - p.floatingThickness <= p.minY || p.floatingAltitude + p.floatingThickness >= p.minY + p.height))
    out.push({ field: 'floatingThickness', message: 'Faixa das ilhas flutuantes fora da altura da dimensão.' });
  if (p.climateScale < 64 || p.climateScale > 16384) out.push({ field: 'climateScale', message: 'Escala climática entre 64 e 16384.' });
  if (p.transitionWidth < 0 || p.transitionWidth > 0.5) out.push({ field: 'transitionWidth', message: 'Largura da transição 0..0.5.' });
  for (const f of TERRAIN_BLOCK_FIELDS) if (used(f) && !(f === 'deepBlock' && p.deepBlock === '') && !isValidBlockState(p[f])) out.push({ field: f, message: `Blockstate inválido: "${p[f]}"` });
  for (const f of ['oceanBiome', 'islandBiome'] as const) if (used(f) && !isValidRL(p[f])) out.push({ field: f, message: `ID inválido: "${p[f]}"` });
  if (used('transitionBiome') && p.transitionBiome && !isValidRL(p.transitionBiome)) out.push({ field: 'transitionBiome', message: `ID inválido: "${p.transitionBiome}"` });
  const ids = new Set<string>();
  const maxY = p.minY + p.height - 1;
  p.layers.forEach((l, i) => {
    const at = `Camada ${i + 1} (${l.name || l.id})`;
    if (!/^[a-z0-9_-]{1,64}$/.test(l.id) || ids.has(l.id)) out.push({ field: 'layers', message: `${at}: ID inválido ou repetido "${l.id}"` });
    ids.add(l.id);
    if (!isValidBlockState(l.block)) out.push({ field: 'layers', message: `${at}: blockstate inválido "${l.block}"` });
    if (l.mode === 'surface') {
      if (!Number.isInteger(l.offset) || l.offset < 0 || l.offset > 256) out.push({ field: 'layers', message: `${at}: início relativo 0..256` });
      if (!Number.isInteger(l.thickness) || l.thickness < 1 || l.thickness > 256) out.push({ field: 'layers', message: `${at}: espessura 1..256` });
    } else if (l.mode === 'absolute') {
      if (!Number.isInteger(l.fromY) || !Number.isInteger(l.toY) || l.fromY > l.toY || l.fromY < p.minY || l.toY > maxY) out.push({ field: 'layers', message: `${at}: intervalo Y deve estar em ${p.minY}..${maxY} com início ≤ fim` });
    } else out.push({ field: 'layers', message: `${at}: modo inválido` });
    const cids = new Set<string>();
    for (const c of l.conditions ?? []) {
      const ct = `${at}, condição ${c.type}`;
      if (!/^[a-z0-9_-]{1,32}$/.test(c.id) || cids.has(c.id)) out.push({ field: 'layers', message: `${ct}: ID inválido ou repetido` });
      cids.add(c.id);
      if (!(LAYER_CONDITION_TYPES as readonly string[]).includes(c.type)) out.push({ field: 'layers', message: `${ct}: tipo indisponível` });
      if (c.type === 'y_range' && (!Number.isInteger(c.fromY) || !Number.isInteger(c.toY) || c.fromY! > c.toY!)) out.push({ field: 'layers', message: `${ct}: intervalo Y inválido` });
      if (c.type === 'biome' && (!c.biomes?.length || c.biomes.some((b) => !isValidRL(b)))) out.push({ field: 'layers', message: `${ct}: lista de biomas vazia ou com ID inválido` });
      if (c.type === 'noise' && (!NOISE_SCALES.includes(c.scale as never) || !(typeof c.min === 'number' && typeof c.max === 'number' && c.min <= c.max))) out.push({ field: 'layers', message: `${ct}: escala (potência de 2) ou limiares inválidos` });
    }
    if (l.mix) {
      if (!NOISE_SCALES.includes(l.mix.scale as never)) out.push({ field: 'layers', message: `${at}: escala da mistura inválida` });
      l.mix.materials.forEach((m, j) => {
        if (!isValidBlockState(m.block)) out.push({ field: 'layers', message: `${at}, material ${j + 1}: blockstate inválido "${m.block}"` });
        if (!(m.min <= m.max)) out.push({ field: 'layers', message: `${at}, material ${j + 1}: limiar mínimo > máximo` });
      });
    }
  });
  for (const m of validateUnderground(p, info.shape === 'floating')) out.push({ field: m.startsWith('Gerador') ? 'caveGenerators' : m.startsWith('Aqu') ? 'aquifer' : 'undergroundBiomes', message: m });
  for (const m of validateDimensionTypeJson(buildDimensionType(p.minY, p.height, p.dimensionType)).filter((x) => !/^(min_y|height)\b/.test(x))) out.push({ field: 'dimensionType', message: `dimension_type: ${m}` });
  for (const m of validateRelief(p.relief, info.hasOcean)) out.push({ field: 'relief', message: m });
  for (const m of validateClimate(p.climate, p.extraBiomes)) out.push({ field: 'climate', message: m });
  for (const m of validateComponents(p.components ?? [], p.minY, p.minY + p.height)) out.push({ field: 'components', message: m });
  if (!Array.isArray(p.surfaceRules ?? [])) out.push({ field: 'surfaceRules', message: 'surfaceRules deve ser uma lista de regras nativas.' });
  p.extraBiomes.forEach((b, i) => {
    if (!isValidRL(b.biome)) out.push({ field: 'extraBiomes', message: `Bioma extra ${i + 1}: ID inválido "${b.biome}"` });
    if (Math.abs(b.temperature) > 1 || Math.abs(b.humidity) > 1) out.push({ field: 'extraBiomes', message: `Bioma extra ${i + 1}: clima fora de -1..1` });
    if (b.zone === 'ocean' && !info.hasOcean) out.push({ field: 'extraBiomes', message: `Bioma extra ${i + 1}: preset sem oceano.` });
  });
  return out;
}

/** Componentes de terreno: IDs estáveis, faixas dentro da altura, escalas e operações válidas. */
export function validateComponents(list: readonly TerrainComponent[], minY: number, maxY: number): string[] {
  const out: string[] = []; const ids = new Set<string>();
  list.forEach((c, i) => {
    const at = `Componente ${i + 1} (${c.name || c.id})`;
    if (!/^[a-z0-9_]{1,48}$/.test(c.id) || ids.has(c.id)) out.push(`${at}: ID inválido ou repetido`);
    ids.add(c.id);
    if (!(TERRAIN_COMPONENT_KINDS as readonly string[]).includes(c.kind)) out.push(`${at}: tipo desconhecido ${c.kind}`);
    if (!(COMBINE_OPS as readonly string[]).includes(c.combine)) out.push(`${at}: operação desconhecida ${c.combine}`);
    if (c.kind === 'native') { if (c.json === undefined) out.push(`${at}: density function ausente`); return; }
    if (!(c.yMin < c.yMax)) out.push(`${at}: Y mínimo deve ser menor que o máximo`);
    if (c.yMin < minY - 64 || c.yMax > maxY + 64) out.push(`${at}: faixa Y fora da dimensão (${minY}..${maxY})`);
    if (!(c.scale >= 4 && c.scale <= 8192)) out.push(`${at}: escala 4..8192`);
    if (!(c.frequency >= 1 && c.frequency <= 6)) out.push(`${at}: frequência (oitavas) 1..6`);
    if (c.noise && !isValidRL(c.noise)) out.push(`${at}: ruído inválido ${c.noise}`);
    if (c.combine === 'blend' && !(typeof c.weight === 'number' && c.weight >= 0 && c.weight <= 1)) out.push(`${at}: peso da mistura 0..1`);
  });
  return out;
}

/** Blocos e biomas que o worldgen exportado referencia (para checagem contra registries reais). */
export function terrainReferencedIds(type: TerrainPresetType, p: TerrainParams): { blocks: string[]; biomes: string[] } {
  const info = TERRAIN_PRESETS[type];
  const blocks = TERRAIN_BLOCK_FIELDS.filter((f) => !info.unused.includes(f) && p[f]).map((f) => blockIdOf(p[f]));
  const biomes = [...biomeRows(type, p).map((z) => z.biome), ...p.undergroundBiomes.map((b) => b.biome).filter(isValidRL)];
  for (const l of p.layers) {
    if (!l.enabled) continue;
    for (const b of [l.block, ...(l.mix?.materials.map((m) => m.block) ?? [])]) if (isValidBlockState(b)) blocks.push(blockIdOf(b));
    for (const c of l.conditions ?? []) if (c.type === 'biome') biomes.push(...(c.biomes ?? []).filter(isValidRL));
  }
  for (const r of p.surfaceRules ?? []) for (const b of surfaceRuleBlocks(r)) if (isValidBlockState(b)) blocks.push(blockIdOf(b));
  return { blocks: [...new Set(blocks.concat('minecraft:bedrock'))], biomes: [...new Set(biomes)] };
}

// ---------------------------------------------------------------- biomas por zona/clima
const advanced = (p: TerrainParams) => p.climate?.enabled === true;
const explicitOf = (p: TerrainParams) => advanced(p) ? p.extraBiomes.filter((b) => b.intervals) : [];
const needsClimate = (p: TerrainParams) => advanced(p) || p.extraBiomes.length > 0 || depthBands(p.undergroundBiomes).some((b) => b.biomes.length > 1);

interface Zone { biome: string; c: [number, number]; t: [number, number]; h: [number, number] }
const CLIMATE_BINS = 6;
const binEdge = (i: number) => Math.round((-1 + (2 * i) / CLIMATE_BINS) * 1e6) / 1e6;
const binCenter = (v: number) => { const i = Math.min(CLIMATE_BINS - 1, Math.max(0, Math.floor(((v + 1) / 2) * CLIMATE_BINS))); return (binEdge(i) + binEdge(i + 1)) / 2; };
type Candidate = { biome: string; temperature: number; humidity: number };

/** Biomas candidatos de uma zona: o principal no centro climático (0,0) + extras daquela zona. */
function candidates(base: string, zone: 'ocean' | 'land', p: TerrainParams): Candidate[] {
  return [{ biome: base, temperature: 0, humidity: 0 }, ...p.extraBiomes.filter((b) => b.zone === zone && !(advanced(p) && b.intervals))];
}
function nearest(cs: Candidate[], t: number, h: number): string {
  let best = cs[0], bd = Infinity;
  for (const c of cs) { const d = (c.temperature - t) ** 2 + (c.humidity - h) ** 2; if (d < bd) { bd = d; best = c; } }
  return best.biome;
}
/** Partição completa temperatura×umidade da zona (grade 6×6): sem lacunas, então um bioma nunca "vaza" para outra zona. */
function partition(cs: Candidate[], c: [number, number]): Zone[] {
  if (cs.length === 1) return [{ biome: cs[0].biome, c, t: [-1, 1], h: [-1, 1] }];
  const out: Zone[] = [];
  for (let i = 0; i < CLIMATE_BINS; i++) for (let j = 0; j < CLIMATE_BINS; j++) {
    const t: [number, number] = [binEdge(i), binEdge(i + 1)], h: [number, number] = [binEdge(j), binEdge(j + 1)];
    out.push({ biome: nearest(cs, (t[0] + t[1]) / 2, (h[0] + h[1]) / 2), c, t, h });
  }
  return out;
}

function zoneBiomes(type: TerrainPresetType, p: TerrainParams): Zone[] {
  const info = TERRAIN_PRESETS[type];
  if (!info.hasOcean) return partition(candidates(p.islandBiome, 'land', p), [-2, 2]);
  const t = round6(p.islandThreshold);
  const w = p.transitionBiome ? round6(p.transitionWidth) : 0;
  return [
    ...partition(candidates(p.oceanBiome, 'ocean', p), [-2, round6(t - w)]),
    ...(w > 0 ? [{ biome: p.transitionBiome, c: [round6(t - w), round6(t + w)] as [number, number], t: [-1, 1] as [number, number], h: [-1, 1] as [number, number] }] : []),
    ...partition(candidates(p.islandBiome, 'land', p), [round6(t + w), 2]),
  ];
}

/** Entradas do multi_noise exportado (superfície por zona, faixas subterrâneas, intervalos explícitos do clima avançado). */
export function biomeRows(type: TerrainPresetType, p: TerrainParams): MultiNoiseRow[] {
  const info = TERRAIN_PRESETS[type];
  const under = info.shape !== 'floating' && p.undergroundBiomes.length > 0;
  const bands = under ? depthBands(p.undergroundBiomes) : [];
  const exp = explicitOf(p);
  const offset = exp.length ? EXPLICIT_PRIORITY : 0;
  const surf: number | [number, number] = under ? [-2, bands[0].from] : 0;
  const t = round6(p.islandThreshold), w = p.transitionBiome ? round6(p.transitionWidth) : 0;
  const zoneC = (z: 'ocean' | 'land'): [number, number] => !info.hasOcean ? [-2, 2] : z === 'ocean' ? [-2, round6(t - w)] : [round6(t + w), 2];
  return [
    ...zoneBiomes(type, p).map((z) => ({ biome: z.biome, parameters: { temperature: z.t, humidity: z.h, continentalness: z.c, erosion: [-1, 1] as [number, number], weirdness: [-1, 1] as [number, number], depth: surf, offset } })),
    ...bands.flatMap((b) => partition(b.biomes, [-2, 2]).map((z) => ({ biome: z.biome, parameters: { temperature: z.t, humidity: z.h, continentalness: z.c, erosion: [-1, 1] as [number, number], weirdness: [-1, 1] as [number, number], depth: [b.from, b.to] as [number, number], offset } }))),
    ...exp.map((b) => {
      const iv = b.intervals!, any: [number, number] = [-2, 2];
      return { biome: b.biome, parameters: { temperature: iv.temperature ?? any, humidity: iv.humidity ?? any, continentalness: iv.continentalness ?? zoneC(b.zone), erosion: iv.erosion ?? any, weirdness: iv.weirdness ?? any, depth: iv.depth ?? surf, offset: 0 } };
    }),
  ];
}

// ---------------------------------------------------------------- geração

/** BlockState JSON; propriedades digitadas ("mod:x[axis=y]") são preservadas verbatim. */
const state = (s: string) => {
  const { id, properties } = parseBlockState(s);
  if (properties) return { Name: id, Properties: properties };
  return id === 'minecraft:water' || id === 'minecraft:lava' ? { Name: id, Properties: { level: '0' } } : { Name: id };
};
const block = (s: string) => ({ type: 'minecraft:block', result_state: state(s) });
const cond = (if_true: unknown, then_run: unknown) => ({ type: 'minecraft:condition', if_true, then_run });
const yAbove = (y: number) => ({ type: 'minecraft:y_above', anchor: { absolute: y }, surface_depth_multiplier: 0, add_stone_depth: false });
/**
 * Regra de uma camada. Surface: stone_depth (conta a partir do ar acima, então acompanha o relevo); com cavernas, camadas que
 * tocam o topo exigem above_preliminary_surface para não pintar o chão das cavernas. Absolute: y_above/not → estrato em todo
 * bloco sólido do intervalo. Surface rules só substituem blocos sólidos: nunca preenchem cavernas nem ar.
 */
function layerRule(l: MaterialLayer, depth: (o: number) => unknown, caveGuard: boolean, dimId: string): unknown {
  const [dns, dpath] = dimId.split(':');
  const noiseRL = (part: string) => `${dns}:${layerNoiseName(dpath, l.id, part)}`;
  // Materiais: faixas do ruído de mistura em ordem (primeira vence) e `block` como fallback.
  let r: unknown = l.mix?.materials.length ? {
    type: 'minecraft:sequence',
    sequence: [...l.mix.materials.map((m) => cond({ type: 'minecraft:noise_threshold', noise: noiseRL('mix'), min_threshold: m.min, max_threshold: m.max }, block(m.block))), block(l.block)],
  } : block(l.block);
  // Condições (AND): aninhadas da última para a primeira → avaliadas na ordem da lista.
  for (const c of [...(l.conditions ?? [])].reverse()) {
    let test: unknown =
      c.type === 'y_range' ? null
      : c.type === 'biome' ? { type: 'minecraft:biome', biome_is: c.biomes ?? [] }
      : c.type === 'noise' ? { type: 'minecraft:noise_threshold', noise: noiseRL(c.id), min_threshold: c.min ?? 0, max_threshold: c.max ?? 1 }
      : c.type === 'steep' ? { type: 'minecraft:steep' }
      : { type: 'minecraft:temperature' };
    if (c.type === 'y_range') {
      const inside = cond(yAbove(c.fromY ?? 0), cond({ type: 'minecraft:not', invert: yAbove((c.toY ?? 0) + 1) }, r));
      if (!c.negate) { r = inside; continue; }
      // NOT (a ≤ y ≤ b) = y < a OU y > b
      r = { type: 'minecraft:sequence', sequence: [cond({ type: 'minecraft:not', invert: yAbove(c.fromY ?? 0) }, r), cond(yAbove((c.toY ?? 0) + 1), r)] };
      continue;
    }
    if (c.negate) test = { type: 'minecraft:not', invert: test };
    r = cond(test, r);
  }
  if (l.mode === 'absolute') return cond(yAbove(l.fromY), cond({ type: 'minecraft:not', invert: yAbove(l.toY + 1) }, r));
  if (l.offset > 0) r = cond({ type: 'minecraft:not', invert: depth(l.offset - 1) }, r);
  r = cond(depth(l.offset + l.thickness - 1), r);
  return caveGuard && l.offset === 0 ? cond({ type: 'minecraft:above_preliminary_surface' }, r) : r;
}

/** Novo ID estável de camada ("layer-N", menor N livre). */
export function newLayerId(layers: readonly MaterialLayer[]): string {
  const used = new Set(layers.map((l) => l.id));
  let n = 1;
  while (used.has(`layer-${n}`)) n++;
  return `layer-${n}`;
}

/**
 * Bloco resultante em Y numa coluna cujo topo sólido é `top` (modelo TS das mesmas regras exportadas, para preview/vista
 * lateral). Aproximações: bedrock e camada profunda sem pontilhado; água/praia avaliadas pela coluna.
 */
/** Contexto opcional do preview. Sem contexto (vista lateral), condições de bioma/ruído/steep/cold contam como atendidas. */
export interface MaterialContext { x: number; z: number; biome?: string; steep?: boolean; cold?: boolean }
const noiseCache = new Map<string, Fbm2D>();
/** Ruído de camada APROXIMADO (mesma estrutura de oitavas; valores ≠ NormalNoise nativo). */
export function layerNoiseApprox(seed: string, noiseName: string, scale: number, x: number, z: number): number {
  const key = `${seed}|${noiseName}`;
  let n = noiseCache.get(key);
  if (!n) { if (noiseCache.size > 256) noiseCache.clear(); n = new Fbm2D(key, LAYER_NOISE_AMPLITUDES); noiseCache.set(key, n); }
  return n.sample(x, z, 2 ** octaveOf(scale));
}
function layerBlock(p: TerrainParams, l: MaterialLayer, y: number, ctx?: MaterialContext): string | null {
  const nz = (part: string, scale: number) => layerNoiseApprox(p.seed, `${l.id}_${part}`, scale, ctx!.x, ctx!.z);
  for (const c of l.conditions ?? []) {
    let ok: boolean;
    if (c.type === 'y_range') ok = y >= (c.fromY ?? 0) && y <= (c.toY ?? 0);
    else if (!ctx) ok = true;
    else if (c.type === 'biome') ok = !!ctx.biome && (c.biomes ?? []).includes(ctx.biome);
    else if (c.type === 'noise') { const v = nz(c.id, c.scale ?? 64); ok = v >= (c.min ?? 0) && v <= (c.max ?? 1); }
    else if (c.type === 'steep') ok = !!ctx.steep;
    else ok = !!ctx.cold;
    if (ctx || c.type === 'y_range') { if (c.negate) ok = !ok; }
    if (!ok) return null;
  }
  if (ctx && l.mix?.materials.length) { const v = nz('mix', l.mix.scale); for (const m of l.mix.materials) if (v >= m.min && v <= m.max) return blockIdOf(m.block); }
  return blockIdOf(l.block);
}

export function materialAt(type: TerrainPresetType, p: TerrainParams, top: number, y: number, ctx?: MaterialContext): string {
  const info = TERRAIN_PRESETS[type];
  const d = top - y;
  if (y <= p.minY + 2) return 'minecraft:bedrock';
  const nearTop = d <= 0 || (p.subsurfaceDepth > 0 && d <= p.subsurfaceDepth);
  const wet = info.hasOcean && top < p.seaLevel;
  if (info.hasOcean && nearTop && (wet || top < p.seaLevel + p.beachHeight)) return blockIdOf(wet ? p.seabedBlock : p.beachBlock);
  for (const l of p.layers) {
    if (!l.enabled) continue;
    if (l.mode === 'absolute' ? y >= l.fromY && y <= l.toY : d >= l.offset && d <= l.offset + l.thickness - 1) { const b = layerBlock(p, l, y, ctx); if (b) return b; }
  }
  if (d <= 0) return blockIdOf(p.surfaceBlock);
  if (nearTop) return blockIdOf(p.subsurfaceBlock);
  if (p.deepBlock && y < p.deepLevel + 4) return blockIdOf(p.deepBlock);
  return blockIdOf(p.stoneBlock);
}

/** Coluna de materiais de `top` até min_y (índice 0 = topo), agrupada em faixas para a vista lateral. */
export function columnBands(type: TerrainPresetType, p: TerrainParams, top: number): { block: string; fromY: number; toY: number }[] {
  const out: { block: string; fromY: number; toY: number }[] = [];
  for (let y = top; y >= p.minY; y--) {
    const b = materialAt(type, p, top, y);
    const last = out[out.length - 1];
    if (last && last.block === b) last.fromY = y; else out.push({ block: b, fromY: y, toY: y });
  }
  return out;
}

function round6(v: number) { return Math.round(v * 1e6) / 1e6; }

/** Nomes dos arquivos de ruído que o preset gera (ResourceLocations estáveis). */
export function terrainNoiseIds(type: TerrainPresetType, dimensionId: string, p: TerrainParams): string[] {
  const id = `${parseRL(dimensionId).namespace}:${parseRL(dimensionId).path}`;
  const out = [`${id}_${TERRAIN_PRESETS[type].noiseSuffix}`];
  if (p.caves) out.push(`${id}_caves`);
  if (needsClimate(p)) out.push(`${id}_temperature`, `${id}_humidity`);
  if (advanced(p)) out.push(`${id}_erosion`, `${id}_weirdness`);
  if (TERRAIN_PRESETS[type].shape !== 'floating') for (const k of Object.keys(reliefDensity({ ns: parseRL(dimensionId).namespace, path: parseRL(dimensionId).path, continents: null, threshold: 0 }, p.relief).noises)) out.push(`${parseRL(dimensionId).namespace}:${k}`);
  const ns0 = id.split(':')[0], path0 = parseRL(dimensionId).path;
  for (const g of p.caveGenerators) if (g.enabled) for (const k of Object.keys(caveDensity(ns0, path0, g).noises)) out.push(`${ns0}:${k}`);
  if (p.aquifer.enabled) for (const k of Object.keys(aquiferRouter(ns0, path0, p.aquifer).noises)) out.push(`${ns0}:${k}`);
  for (const l of p.layers) if (l.enabled) for (const [part] of layerNoises(l)) out.push(`${id.split(':')[0]}:${layerNoiseName(parseRL(dimensionId).path, l.id, part)}`);
  return out;
}

/**
 * Gera os recursos de worldgen 1.21.1. Retorna mapa caminho → JSON, em ordem determinística.
 * Relevo 2D: d = (H0 - y) + A·s(x,z), piso em (seaLevel - oceanDepth); superfície em y ≈ seaLevel + base + A·(s - limiar).
 * Flutuante: d = n3(x,y,z) - limiar + 2·perfil(y), perfil = 0 no centro da faixa e -1 fora dela.
 */
export function generateTerrain(type: TerrainPresetType, dimensionId: string, p: TerrainParams): Record<string, unknown> {
  const info = TERRAIN_PRESETS[type];
  const { namespace: ns, path } = parseRL(dimensionId);
  const id = `${ns}:${path}`;
  const mainNoise = `${id}_${info.noiseSuffix}`;
  const maxY = p.minY + p.height;
  const xz = round6(64 / p.islandScale);
  const grad = (c: number) => ({ type: 'minecraft:y_clamped_gradient', from_y: p.minY, to_y: maxY, from_value: round6(c - p.minY), to_value: round6(c - maxY) });
  const noise2d = { type: 'minecraft:cache_2d', argument: { type: 'minecraft:noise', noise: mainNoise, xz_scale: xz, y_scale: 0 } };
  const zero = 0;
  let terrain: unknown, continents: unknown = zero, base: unknown = zero;
  const reliefFns: Record<string, unknown> = {}, reliefNoises: Record<string, unknown> = {};
  if (info.shape === 'floating') {
    const c = p.floatingAltitude, T = p.floatingThickness;
    const up = { type: 'minecraft:y_clamped_gradient', from_y: c - T, to_y: c, from_value: -1, to_value: 0 };
    const down = { type: 'minecraft:y_clamped_gradient', from_y: c, to_y: c + T, from_value: 0, to_value: -1 };
    const n3 = { type: 'minecraft:noise', noise: mainNoise, xz_scale: xz, y_scale: round6(xz * 2) };
    terrain = { type: 'minecraft:add', argument1: { type: 'minecraft:add', argument1: n3, argument2: round6(-p.islandThreshold) }, argument2: { type: 'minecraft:mul', argument1: { type: 'minecraft:min', argument1: up, argument2: down }, argument2: 2 } };
  } else {
    // s(x,z): ruído direto (heightmap) ou crista 0.6-|n| (ridged). continentalness = s, então zonas de bioma seguem o relevo.
    const s = info.shape === 'ridged' ? { type: 'minecraft:add', argument1: { type: 'minecraft:mul', argument1: { type: 'minecraft:abs', argument: noise2d }, argument2: -1 }, argument2: 0.6 } : noise2d;
    const t = type === 'worldforge:flat' ? 0 : p.islandThreshold;
    const h0 = p.seaLevel + p.baseHeight - p.islandHeight * t + 0.5;
    let relief: unknown = p.islandHeight === 0 ? grad(h0) : { type: 'minecraft:add', argument1: grad(h0), argument2: { type: 'minecraft:mul', argument1: s, argument2: p.islandHeight } };
    // 0.8.3: modificadores encadeados (density functions referenciadas por ID) somados ao relevo do preset.
    const rd = reliefDensity({ ns, path, continents: info.hasOcean ? s : null, threshold: t }, p.relief);
    if (rd.ref) { relief = { type: 'minecraft:add', argument1: relief, argument2: rd.ref }; Object.assign(reliefFns, rd.functions); Object.assign(reliefNoises, rd.noises); }
    base = s;
    terrain = info.hasOcean ? { type: 'minecraft:max', argument1: relief, argument2: grad(p.seaLevel - p.oceanDepth + 0.5) } : relief;
    if (info.hasOcean) continents = s;
  }
  // 1.3: composição modular (união/interseção/subtração/mistura) antes das cavernas, que atravessam todos os componentes.
  const composed = (p.components ?? []).some((c) => c.enabled) ? composeComponents(terrain, p.components, id) : null;
  let finalDensity = composed ? composed.density : terrain;
  if (p.caves) {
    const cxz = round6(64 / p.caveScale);
    const cave = { type: 'minecraft:add', argument1: { type: 'minecraft:abs', argument: { type: 'minecraft:noise', noise: `${id}_caves`, xz_scale: cxz, y_scale: round6(cxz * 1.5) } }, argument2: round6(-p.caveThreshold) };
    // Sem cavernas na camada de bedrock (min_y..min_y+8).
    const floorGuard = { type: 'minecraft:y_clamped_gradient', from_y: p.minY, to_y: p.minY + 8, from_value: 1, to_value: 0 };
    finalDensity = { type: 'minecraft:min', argument1: finalDensity, argument2: { type: 'minecraft:add', argument1: cave, argument2: floorGuard } };
  }
  const gens = p.caveGenerators.filter((g) => g.enabled);
  const extraNoises: Record<string, unknown> = {};
  if (gens.length) {
    // 0.8.2: geradores combinados por min; guarda da bedrock (min_y..min_y+8) aplicada a todos.
    const floorGuard = { type: 'minecraft:y_clamped_gradient', from_y: p.minY, to_y: p.minY + 8, from_value: 1, to_value: 0 };
    const terms = gens.map((g) => { const c = caveDensity(ns, path, g); Object.assign(extraNoises, c.noises); return c.density; });
    finalDensity = { type: 'minecraft:min', argument1: finalDensity, argument2: { type: 'minecraft:add', argument1: caveDensityCombine(terms), argument2: floorGuard } };
  }
  const aq = p.aquifer.enabled ? aquiferRouter(ns, path, p.aquifer) : null;
  if (aq) Object.assign(extraNoises, aq.noises);
  const under = info.shape !== 'floating' && p.undergroundBiomes.length > 0;

  const aboveWater = (addStone: boolean) => ({ type: 'minecraft:water', offset: -1, surface_depth_multiplier: 0, add_stone_depth: addStone });
  const aboveBeach = (addStone: boolean) => ({ type: 'minecraft:y_above', anchor: { absolute: p.seaLevel + p.beachHeight }, surface_depth_multiplier: 0, add_stone_depth: addStone });
  const depth = (offset: number) => ({ type: 'minecraft:stone_depth', offset, add_surface_depth: false, secondary_depth_range: 0, surface_type: 'floor' });
  const layer = (topBlock: string, addStone: boolean) => info.hasOcean ? {
    type: 'minecraft:sequence',
    sequence: [
      cond(aboveWater(addStone), { type: 'minecraft:sequence', sequence: [cond(aboveBeach(addStone), block(topBlock)), block(p.beachBlock)] }),
      block(p.seabedBlock),
    ],
  } : block(topBlock);
  const bedrock = cond({ type: 'minecraft:vertical_gradient', random_name: 'minecraft:bedrock_floor', true_at_and_below: { above_bottom: 0 }, false_at_and_above: { above_bottom: 5 } }, block('minecraft:bedrock'));
  const deep = p.deepBlock ? [cond({ type: 'minecraft:vertical_gradient', random_name: `${id}_deep`, true_at_and_below: { absolute: p.deepLevel }, false_at_and_above: { absolute: p.deepLevel + 8 } }, block(p.deepBlock))] : [];
  const active = p.layers.filter((l) => l.enabled);
  const surfaceRule = !active.length ? {
    type: 'minecraft:sequence',
    sequence: [
      bedrock,
      ...(p.surfaceRules ?? []),
      cond(depth(0), layer(p.surfaceBlock, false)),
      ...(p.subsurfaceDepth > 0 ? [cond(depth(p.subsurfaceDepth), layer(p.subsurfaceBlock, true))] : []),
      ...deep,
    ],
  } : {
    // Com camadas: praia/fundo do oceano primeiro (preservados), depois camadas na ordem, depois topo/subsuperfície.
    type: 'minecraft:sequence',
    sequence: [
      bedrock,
      ...(p.surfaceRules ?? []),
      ...(info.hasOcean ? [[0, false], ...(p.subsurfaceDepth > 0 ? [[p.subsurfaceDepth, true]] : [])].map(([d, st]) =>
        cond(depth(d as number), cond({ type: 'minecraft:not', invert: aboveBeach(st as boolean) }, { type: 'minecraft:sequence', sequence: [cond(aboveWater(st as boolean), block(p.beachBlock)), block(p.seabedBlock)] }))) : []),
      ...active.map((l) => layerRule(l, depth, (p.caves || p.caveGenerators.some((g) => g.enabled)) && info.shape !== 'floating', `${ns}:${path}`)),
      cond(depth(0), block(p.surfaceBlock)),
      ...(p.subsurfaceDepth > 0 ? [cond(depth(p.subsurfaceDepth), block(p.subsurfaceBlock))] : []),
      ...deep,
    ],
  };
  const climateNoise = (suffix: string) => ({ type: 'minecraft:cache_2d', argument: { type: 'minecraft:noise', noise: `${id}_${suffix}`, xz_scale: round6(64 / p.climateScale), y_scale: 0 } });
  const climate = needsClimate(p), adv = advanced(p);
  const noiseSettings = {
    sea_level: p.seaLevel,
    disable_mob_generation: false,
    aquifers_enabled: !!aq,
    ore_veins_enabled: false,
    legacy_random_source: false,
    default_block: state(p.stoneBlock),
    default_fluid: state(p.fluidBlock),
    noise: { min_y: p.minY, height: p.height, size_horizontal: 1, size_vertical: 2 },
    noise_router: {
      barrier: zero, fluid_level_floodedness: zero, fluid_level_spread: zero, lava: zero,
      ...(aq ? aq.router : {}),
      temperature: climate ? climateNoise('temperature') : zero, vegetation: climate ? climateNoise('humidity') : zero,
      continents, erosion: zero, depth: under ? { type: 'minecraft:mul', argument1: terrain, argument2: round6(1 / DEPTH_SCALE) } : zero, ridges: zero,
      ...(adv ? {
        ...Object.fromEntries(CLIMATE_NOISE_AXES.map((a) => [ROUTER_FIELD[a], climateAxisDensity(`${id}_${a}`, p.climate[a])])),
        continents: base,
        depth: info.shape !== 'floating' ? { type: 'minecraft:mul', argument1: terrain, argument2: round6(1 / DEPTH_SCALE) } : zero,
      } : {}),
      initial_density_without_jaggedness: terrain, final_density: finalDensity,
      vein_toggle: zero, vein_ridged: zero, vein_gap: zero,
    },
    spawn_target: [],
    surface_rule: surfaceRule,
  };
  const dimension = {
    type: id,
    generator: {
      type: 'minecraft:noise',
      settings: id,
      biome_source: {
        type: 'minecraft:multi_noise',
        biomes: biomeRows(type, p),
      },
    },
  };
  const dimensionType = buildDimensionType(p.minY, p.height, p.dimensionType);

  const out: Record<string, unknown> = {
    [`data/${ns}/dimension/${path}.json`]: dimension,
    [`data/${ns}/dimension_type/${path}.json`]: dimensionType,
    [`data/${ns}/worldgen/noise/${path}_${info.noiseSuffix}.json`]: { firstOctave: info.noise.firstOctave, amplitudes: [...info.noise.amplitudes] },
  };
  if (p.caves) out[`data/${ns}/worldgen/noise/${path}_caves.json`] = { firstOctave: -6, amplitudes: [1, 0.5] };
  for (const [k, v] of Object.entries(extraNoises)) out[`data/${ns}/worldgen/noise/${k}.json`] = v;
  for (const l of active) for (const [part, scale] of layerNoises(l)) out[`data/${ns}/worldgen/noise/${layerNoiseName(path, l.id, part)}.json`] = { firstOctave: octaveOf(scale), amplitudes: [...LAYER_NOISE_AMPLITUDES] };
  if (climate) for (const s of ['temperature', 'humidity']) out[`data/${ns}/worldgen/noise/${path}_${s}.json`] = { firstOctave: -6, amplitudes: [1, 1, 0.5] };
  if (adv) for (const s of ['erosion', 'weirdness']) out[`data/${ns}/worldgen/noise/${path}_${s}.json`] = { ...CLIMATE_NOISE_DEF, amplitudes: [...CLIMATE_NOISE_DEF.amplitudes] };
  for (const [k, v] of Object.entries(composed?.noises ?? {})) { const r = parseRL(k); out[`data/${r.namespace}/worldgen/noise/${r.path}.json`] = v; }
  for (const [k, v] of Object.entries(reliefNoises)) out[`data/${ns}/worldgen/noise/${k}.json`] = v;
  for (const [k, v] of Object.entries(reliefFns)) out[`data/${ns}/worldgen/density_function/${k}.json`] = v;
  out[`data/${ns}/worldgen/noise_settings/${path}.json`] = noiseSettings;
  return out;
}

// ---------------------------------------------------------------- preview APROXIMADO

/** Preview local leve (mesmas fórmulas, ruído próprio ≠ NormalNoise nativo). Cavernas não aparecem no mapa de altura. */
export function previewTerrain(type: TerrainPresetType, dimensionId: string, p: TerrainParams, req: SampleRequest): TerrainSample {
  const info = TERRAIN_PRESETS[type];
  const g = sampleGrid(req);
  const fbm = new Fbm2D(p.seed, info.noise.amplitudes);
  const freq = 1 / p.islandScale;
  const maxY = p.minY + p.height - 1;
  const relief = new ReliefApprox(p.seed, info.shape === 'floating' ? [] : p.relief, info.hasOcean ? { threshold: p.islandThreshold } : null);
  const adv = advanced(p) ? new ClimateApprox(p.seed, p.climate) : null;
  const rows = adv ? biomeRows(type, p).filter((r) => typeof r.parameters.depth === 'number' ? true : r.parameters.depth[0] <= 0) : [];
  const climateMaps = adv ? { temperature: [] as number[], humidity: [] as number[], continentalness: [] as number[], erosion: [] as number[], weirdness: [] as number[] } : undefined;
  const climate = p.extraBiomes.length ? { t: new Fbm2D(`${p.seed}#temperature`, [1, 1, 0.5]), h: new Fbm2D(`${p.seed}#humidity`, [1, 1, 0.5]), f: 1 / p.climateScale } : null;
  const oceanC = candidates(p.oceanBiome, 'ocean', p), landC = candidates(p.islandBiome, 'land', p);
  const biomePalette: string[] = [];
  const bi = (b: string) => { let i = biomePalette.indexOf(b); if (i < 0) { i = biomePalette.length; biomePalette.push(b); } return i; };
  bi(info.hasOcean ? p.oceanBiome : p.islandBiome); bi(p.islandBiome);
  const surfacePalette: string[] = [];
  const si = (b: string) => { let i = surfacePalette.indexOf(b); if (i < 0) { i = surfacePalette.length; surfacePalette.push(b); } return i; };
  [p.surfaceBlock, p.beachBlock, p.seabedBlock].forEach((b) => si(blockIdOf(b)));
  const n = g.width * g.depth;
  const heights = new Array<number>(n), water = new Array<number>(n), biomes = new Array<number>(n), surface = new Array<number>(n);
  const tw = p.transitionBiome ? p.transitionWidth : 0;
  for (let j = 0; j < g.depth; j++) {
    for (let i = 0; i < g.width; i++) {
      const x = g.originX + i * g.step, z = g.originZ + j * g.step;
      const k = j * g.width + i;
      let top: number, s = 0;
      if (info.shape === 'floating') {
        // Varre a faixa de cima para baixo; ruído 3D aproximado por dois planos 2D deslocados em y.
        top = p.minY;
        for (let y = p.floatingAltitude + p.floatingThickness; y >= p.floatingAltitude - p.floatingThickness; y -= 2) {
          const prof = -Math.min(1, Math.abs(y - p.floatingAltitude) / p.floatingThickness);
          const n3 = 0.5 * (fbm.sample(x, z + y * 2, freq) + fbm.sample(x + y * 2, z, freq)) * 1.4;
          if (n3 - p.islandThreshold + 2 * prof > 0) { top = y; break; }
        }
      } else {
        const v = fbm.sample(x, z, freq);
        s = info.shape === 'ridged' ? 0.6 - Math.abs(v) : v;
        const t = type === 'worldforge:flat' ? 0 : p.islandThreshold;
        top = Math.floor(p.seaLevel + p.baseHeight + p.islandHeight * (s - t) + (relief.empty ? 0 : relief.offset(x, z, s)));
        if (info.hasOcean) top = Math.max(p.seaLevel - p.oceanDepth, top);
        top = Math.min(maxY, Math.max(p.minY, top));
      }
      heights[k] = top;
      water[k] = info.shape !== 'floating' && top < p.seaLevel ? 1 : 0;
      // Quantizado na mesma grade 6×6 do multi_noise exportado.
      const ct = climate ? binCenter(climate.t.sample(x, z, climate.f)) : 0, ch = climate ? binCenter(climate.h.sample(x, z, climate.f)) : 0;
      const zone = !info.hasOcean ? 'land' : s < p.islandThreshold - tw ? 'ocean' : s < p.islandThreshold + tw ? 'transition' : 'land';
      if (adv && climateMaps) {
        // Clima avançado: mesma busca de fitness do multi_noise sobre as entradas exportadas (depth ≈ 0 na superfície).
        const tp = { temperature: adv.at('temperature', x, z), humidity: adv.at('humidity', x, z), continentalness: s, erosion: adv.at('erosion', x, z), weirdness: adv.at('weirdness', x, z), depth: 0 };
        for (const a of ['temperature', 'humidity', 'continentalness', 'erosion', 'weirdness'] as const) climateMaps[a].push(tp[a]);
        biomes[k] = bi(nearestRow(rows, tp));
      } else biomes[k] = zone === 'transition' ? bi(p.transitionBiome) : bi(nearest(zone === 'ocean' ? oceanC : landC, ct, ch));
      surface[k] = si(materialAt(type, p, top, top, { x, z, biome: biomePalette[biomes[k]] }));
    }
  }
  return { source: 'approximate', dimension: dimensionId, ...g, seaLevel: p.seaLevel, heights, water, biomePalette, biomes, surfacePalette, surface, ...(climateMaps ? { climate: climateMaps } : {}) };
}

// ---------------------------------------------------------------- corte vertical APROXIMADO (0.8.2)
export interface UndergroundSection { x0: number; z: number; step: number; yStep: number; minY: number; cols: number; rows: number; tops: number[]; cells: Uint8Array; band: Int8Array }
/** Células: 0 rocha, 1 caverna (ar), 2 caverna alagada (aprox.), 3 céu, 4 mar, 5 bedrock. band = índice da faixa subterrânea (-1 superfície). */
export const SECTION_CELL = ['rock', 'cave', 'cave_water', 'sky', 'sea', 'bedrock'] as const;
export function undergroundSection(type: TerrainPresetType, p: TerrainParams, z: number, x0: number, cols: number, step: number, yStep = 2): UndergroundSection | null {
  const info = TERRAIN_PRESETS[type];
  if (info.shape === 'floating') return null;
  const fbm = new Fbm2D(p.seed, info.noise.amplitudes);
  const relief = new ReliefApprox(p.seed, p.relief, info.hasOcean ? { threshold: p.islandThreshold } : null);
  const rows = Math.ceil(p.height / yStep), maxY = p.minY + p.height - 1;
  const cells = new Uint8Array(cols * rows), band = new Int8Array(cols * rows).fill(-1), tops: number[] = [];
  const gens = p.caveGenerators.filter((g) => g.enabled).map((g) => ({ g, a: new Fbm2D(`${p.seed}#cave_${g.id}`, [1, g.roughness]), b: new Fbm2D(`${p.seed}#cave_${g.id}_b`, [1, g.roughness]), m: new Fbm2D(`${p.seed}#cave_${g.id}_m`, [1]) }));
  const legacy = p.caves ? new Fbm2D(`${p.seed}#caves`, [1, 0.5]) : null;
  const flood = p.aquifer.enabled ? new Fbm2D(`${p.seed}#flood`, [1]) : null;
  const bands = depthBands(p.undergroundBiomes);
  for (let i = 0; i < cols; i++) {
    const x = x0 + i * step, v = fbm.sample(x, z, 1 / p.islandScale);
    const s = info.shape === 'ridged' ? 0.6 - Math.abs(v) : v, t = type === 'worldforge:flat' ? 0 : p.islandThreshold;
    let top = Math.floor(p.seaLevel + p.baseHeight + p.islandHeight * (s - t) + (relief.empty ? 0 : relief.offset(x, z, s)));
    if (info.hasOcean) top = Math.max(p.seaLevel - p.oceanDepth, top);
    top = Math.min(maxY, Math.max(p.minY, top)); tops.push(top);
    const xs = x + 0.618 * z;
    for (let r = 0; r < rows; r++) {
      const y = p.minY + r * yStep, k = r * cols + i;
      if (y > top) { cells[k] = y <= p.seaLevel ? 4 : 3; continue; }
      if (y < p.minY + 5) { cells[k] = 5; continue; }
      const depth = top - y;
      for (let b = bands.length - 1; b >= 0; b--) if (depth >= bands[b].minDepth) { band[k] = b; break; }
      let cave = !!legacy && y >= p.minY + 8 && Math.abs(legacy.sample(xs, y * 1.5, 1 / p.caveScale)) < p.caveThreshold;
      for (const { g, a, b, m } of gens) {
        if (cave) break;
        if (y < g.minY || y > g.maxY) continue;
        if (g.frequency < 1 && -m.sample(x, z, 1 / 256) + 1 - 2 * g.frequency > 0) continue;
        const f = 1 / g.scale, n1 = a.sample(xs, y * g.verticalStretch, f);
        const d = g.shape === 'cheese' ? 0.6 - g.opening - n1 : g.shape === 'fissure' ? Math.abs(n1) - g.opening : Math.max(Math.abs(n1), Math.abs(b.sample(xs + 977, y * g.verticalStretch, f))) - g.opening;
        cave = d < 0;
      }
      cells[k] = !cave ? 0 : y <= p.seaLevel && (!flood || flood.sample(xs, y, 1 / 48) + p.aquifer.floodedness > 0.3) ? 2 : 1;
    }
  }
  return { x0, z, step, yStep, minY: p.minY, cols, rows, tops, cells, band };
}
