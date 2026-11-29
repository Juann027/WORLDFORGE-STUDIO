import type { OceanIslandsParams } from '@worldforge/worldgen';
import type { CalamidadeModule } from '@worldforge/calamidade';

export const PROJECT_FORMAT = 'worldforge-project';
export const PROJECT_FORMAT_VERSION = 1;
export const PROJECT_FILE = 'worldforge.project.json';
export const TARGET = { minecraft: '1.21.1', loader: 'neoforge', loaderRange: '[21.1,21.2)', java: 21, packFormat: 48 } as const;

/** Módulos navegáveis. Só `terrain` (preset ocean_islands) tem editor funcional na 0.1. */
export const MODULE_IDS = ['terrain', 'biomes', 'ores', 'structures', 'vegetation', 'mob_spawns', 'atmosphere', 'events', 'calamidade'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export interface Dependency {
  id: string;
  kind: 'minecraft' | 'loader' | 'mod' | 'datapack';
  versionRange: string;
  required: boolean;
  reason?: string;
}

export interface OceanIslandsPreset { type: 'worldforge:ocean_islands'; version: number; params: OceanIslandsParams }

export interface DimensionDef {
  /** ResourceLocation estável da dimensão (também usada por dimension_type e noise_settings). */
  id: string;
  preset: OceanIslandsPreset;
  [k: string]: unknown;
}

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
  [k: string]: unknown;
}

/** Tipos de conteúdo consultáveis no Bridge (registries do Minecraft carregado, vanilla e mods). */
export const CONTENT_KINDS = ['block', 'fluid', 'entity', 'biome', 'tag', 'structure', 'structure_set', 'configured_feature', 'placed_feature', 'density_function'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

/** Referência a conteúdo de outro mod, registrada ao escolher no navegador. Só metadados: nunca assets. */
export interface ContentRef {
  kind: ContentKind;
  /** Mod dono (resolvido pelo Bridge); fallback = namespace. */
  mod: string;
  modVersion?: string;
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
  modules: { calamidade: CalamidadeModule; [k: string]: unknown };
  /** ID original (sem propriedades) → origem. Opcional; preservado verbatim. */
  contentRefs?: Record<string, ContentRef>;
  [k: string]: unknown;
}

export interface Issue { level: 'error' | 'warning'; path: string; message: string }
