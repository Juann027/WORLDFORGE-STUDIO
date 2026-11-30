import { TERRAIN_PRESETS, isTerrainPreset, terrainReferencedIds, terrainNoiseIds, type TerrainParams, type TerrainPresetType } from '@worldforge/worldgen';
import type { DimensionDef, ImportedPreset, TerrainPreset } from './schema';

export type TerrainDimension = DimensionDef & { preset: TerrainPreset };
export type ImportedDimension = DimensionDef & { preset: ImportedPreset };

export const isTerrainDimension = (d: DimensionDef): d is TerrainDimension => isTerrainPreset(d.preset.type);
export const isImportedDimension = (d: DimensionDef): d is ImportedDimension => d.preset.type === 'worldforge:imported';

export function dimensionSeed(d: DimensionDef): string {
  return isTerrainDimension(d) ? d.preset.params.seed : isImportedDimension(d) ? d.preset.seed : '0';
}

export function presetLabel(d: DimensionDef): string {
  return isTerrainDimension(d) ? TERRAIN_PRESETS[d.preset.type].label : isImportedDimension(d) ? 'importada' : d.preset.type;
}

/** Blocos/biomas usados pelo worldgen GERADO (dimensões importadas ficam como JSON preservado). */
export function dimensionReferencedIds(d: DimensionDef): { blocks: string[]; biomes: string[] } {
  return isTerrainDimension(d) ? terrainReferencedIds(d.preset.type, d.preset.params) : { blocks: [], biomes: [] };
}

export function dimensionNoiseIds(d: DimensionDef): string[] {
  return isTerrainDimension(d) ? terrainNoiseIds(d.preset.type, d.id, d.preset.params) : [];
}

/** Troca o preset mantendo seed, alturas, blocos e biomas (parâmetros compartilhados); o resto vem do novo padrão. */
export function switchTerrainPreset(d: TerrainDimension, type: TerrainPresetType): TerrainDimension {
  const keep: (keyof TerrainParams)[] = ['seed', 'minY', 'height', 'surfaceBlock', 'subsurfaceBlock', 'stoneBlock', 'beachBlock', 'seabedBlock', 'fluidBlock', 'oceanBiome', 'caves', 'caveScale', 'caveThreshold', 'extraBiomes', 'climateScale', 'transitionBiome', 'transitionWidth', 'layers', 'relief', 'climate'];
  const params = structuredClone(TERRAIN_PRESETS[type].defaults) as TerrainParams;
  for (const k of keep) (params as unknown as Record<string, unknown>)[k] = structuredClone(d.preset.params[k]);
  if (!TERRAIN_PRESETS[type].hasOcean) params.extraBiomes = params.extraBiomes.filter((b) => b.zone === 'land');
  return { ...d, preset: { type, version: d.preset.version, params } };
}
