import { TERRAIN_PRESETS, TERRAIN_PRESET_VERSION, generateTerrain, previewTerrain, terrainReferencedIds, validateTerrain, type TerrainIssue, type TerrainParams } from './terrain';
import type { SampleRequest, TerrainSample } from './sample';

/** Compatibilidade 0.1–0.3: o preset de ilhas oceânicas é um dos presets do motor de terreno (terrain.ts). */
export const OCEAN_ISLANDS_PRESET = 'worldforge:ocean_islands';
export const OCEAN_ISLANDS_PRESET_VERSION = TERRAIN_PRESET_VERSION;
export type OceanIslandsParams = TerrainParams;
export const OCEAN_ISLANDS_DEFAULTS: Readonly<OceanIslandsParams> = TERRAIN_PRESETS['worldforge:ocean_islands'].defaults;
export const ISLAND_NOISE = TERRAIN_PRESETS['worldforge:ocean_islands'].noise;
export type ParamIssue = TerrainIssue;

export const validateOceanIslands = (p: OceanIslandsParams): ParamIssue[] => validateTerrain(OCEAN_ISLANDS_PRESET, p);
export const referencedIds = (p: OceanIslandsParams) => terrainReferencedIds(OCEAN_ISLANDS_PRESET, p);
export const generateOceanIslands = (dimensionId: string, p: OceanIslandsParams) => generateTerrain(OCEAN_ISLANDS_PRESET, dimensionId, p);
export const previewOceanIslands = (dimensionId: string, p: OceanIslandsParams, req: SampleRequest): TerrainSample => previewTerrain(OCEAN_ISLANDS_PRESET, dimensionId, p, req);
