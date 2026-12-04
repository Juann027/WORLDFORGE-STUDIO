import type { NativeBaseline } from './worldgenImport';
import type { OresModule, StructureNbtSummary, StructuresModule, TerrainParams, VegetationModule, TerrainPresetType } from '@worldforge/worldgen';
import type { MobSpawnsModule } from './mobSpawns';
import type { CalamidadeModule } from '@worldforge/calamidade';

export const PROJECT_FORMAT = 'worldforge-project';
export const PROJECT_FORMAT_VERSION = 1;
export const PROJECT_FILE = 'worldforge.project.json';
export const TARGET = { minecraft: '1.21.1', loader: 'neoforge', loaderRange: '[21.1,21.2)', java: 21, packFormat: 48 } as const;

/** Módulos navegáveis. `terrain`, `biomes` (0.4), `ores` (0.5), `structures` (0.6.1) e `vegetation` (0.6.2) têm editor funcional; os demais são reservados. */
export const MODULE_IDS = ['composition', 'terrain', 'worldgen', 'biomes', 'ores', 'structures', 'vegetation', 'mob_spawns', 'underground', 'atmosphere', 'events', 'calamidade'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export interface Dependency {
  id: string;
  kind: 'minecraft' | 'loader' | 'mod' | 'datapack';
  versionRange: string;
  required: boolean;
  reason?: string;
}

/** Preset de terreno gerado pelo WorldForge (worldgen/terrain.ts). Todos compartilham TerrainParams. */
export interface TerrainPreset { type: TerrainPresetType; version: number; params: TerrainParams }
/** @deprecated use TerrainPreset */
export type OceanIslandsPreset = TerrainPreset;
export const IMPORTED_PRESET = 'worldforge:imported';
/**
 * Dimensão importada de datapack/mod: NÃO é convertida em preset. Os JSON ficam em `resources` (verbatim) e são
 * editados campo a campo; o worldgen não gera nada para ela.
 */
export interface ImportedPreset {
  type: typeof IMPORTED_PRESET;
  version: number;
  /** Seed recomendada para o mundo de teste/preview nativo. */
  seed: string;
  /** Caminho do JSON da dimensão em `resources`. */
  source: string;
}

export interface DimensionDef {
  /** ResourceLocation estável da dimensão (também usada por dimension_type e noise_settings). */
  id: string;
  preset: TerrainPreset | ImportedPreset;
  [k: string]: unknown;
}

/** Origem de um recurso importado de terceiros: só é exportado se o usuário o modificar (override), nunca cópia intacta. */
export interface ResourceOrigin { origin: AssetOrigin; source: string; modId?: string; sha256: string }

export type AssetKind = 'texture' | 'model' | 'blockstate' | 'json' | 'data' | 'mod-metadata' | 'nbt' | 'schem' | 'bbmodel' | 'other';
export type AssetOrigin = 'user' | 'resource-pack' | 'datapack' | 'mod-jar' | 'vanilla-installation';

export interface AssetEntry {
  /** Caminho lógico dentro de um pack (assets/<ns>/... ou data/<ns>/...). Único no projeto. */
  path: string;
  kind: AssetKind;
  origin: AssetOrigin;
  /** Arquivo de onde veio (nome do ZIP/JAR/PNG). */
  source: string;
  modId?: string;
  sha256: string;
  size: number;
  /** Bloco associado (ResourceLocation). Visual: não implica registro no Minecraft. */
  blockId?: string;
  /** Cor média (#rrggbb) para paleta/preview. */
  color?: string;
  /** Conteúdo binário salvo em <projeto>/assets/<path>. */
  stored: boolean;
  /** Resumo de Structure NBT (dimensões, materiais), calculado na importação. */
  structure?: StructureNbtSummary;
  [k: string]: unknown;
}

/** Tipos de conteúdo consultáveis no Bridge (registries do Minecraft carregado, vanilla e mods). */
export const CONTENT_KINDS = ['block', 'item', 'fluid', 'entity', 'dimension', 'dimension_type', 'biome', 'tag', 'structure', 'structure_set', 'template_pool', 'processor_list', 'configured_feature', 'placed_feature', 'density_function', 'noise_settings', 'noise', 'configured_carver', 'damage_type'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

/** Referência a conteúdo de outro mod, registrada ao escolher no navegador. Só metadados: nunca assets. */
export interface ContentRef {
  kind: ContentKind;
  /** Mod dono (resolvido pelo Bridge); fallback = namespace. */
  mod: string;
  modVersion?: string;
  catalog?: string;
  registry?: string;
  ownership?: 'namespace-match' | 'unknown';
  /** Propriedades do blockstate e valores possíveis, como o Bridge reportou. */
  properties?: Record<string, string[]>;
  [k: string]: unknown;
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  formatVersion: number;
  meta: {
    id: string;
    name: string;
    namespace: string;
    goal: string;
    minecraft: string;
    loader: { name: string; version: string };
    revision: number;
    [k: string]: unknown;
  };
  dependencies: Dependency[];
  dimensions: DimensionDef[];
  /** Recursos JSON Minecraft importados, por caminho (data/... ou assets/...), preservados verbatim. */
  resources: Record<string, unknown>;
  assets: AssetEntry[];
  modules: { calamidade: CalamidadeModule; ores?: OresModule; structures?: StructuresModule; vegetation?: VegetationModule; mob_spawns?: MobSpawnsModule; [k: string]: unknown };
  /** ID original (sem propriedades) → origem. Opcional; preservado verbatim. */
  contentRefs?: Record<string, ContentRef>;
  /** Caminho de recurso → origem (recursos de worldgen importados de JARs de mods). */
  resourceOrigins?: Record<string, ResourceOrigin>;
  /** 1.3: texto original e hashes de cada JSON de dados importado (linha de base nativa; ver nativeWorldgen.ts). */
  nativeBaseline?: NativeBaseline;
  [k: string]: unknown;
}

export interface Issue { level: 'error' | 'warning'; path: string; message: string }
