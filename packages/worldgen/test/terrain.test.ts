import { describe, expect, it } from 'vitest';
import { TERRAIN_PRESETS, TERRAIN_PRESET_TYPES, generateTerrain, previewTerrain, terrainDefaults, terrainReferencedIds, validateTerrain } from '../src';

describe('presets de terreno', () => {
  for (const t of TERRAIN_PRESET_TYPES) it(`${t}: padrões válidos, recursos coerentes e preview`, () => {
    const p = terrainDefaults(t);
    expect(validateTerrain(t, p)).toEqual([]);
    const files = generateTerrain(t, 'wf:dim', p);
    const ns = files['data/wf/worldgen/noise_settings/dim.json'] as any;
    expect(Object.keys(ns.noise_router)).toHaveLength(15);
    expect(files[`data/wf/worldgen/noise/dim_${TERRAIN_PRESETS[t].noiseSuffix}.json`]).toBeTruthy();
    const s = previewTerrain(t, 'wf:dim', p, { centerX: 0, centerZ: 0, size: 512, step: 16 });
    expect(s.heights.every((h) => h >= p.minY && h < p.minY + p.height)).toBe(true);
    expect(new Set(s.heights).size).toBeGreaterThan(t === 'worldforge:flat' ? 0 : 3);
  });

  it('cavernas, camada profunda, clima e transição geram ruídos e zonas sem lacunas', () => {
    const p = { ...terrainDefaults('worldforge:continents'), caves: true, transitionBiome: 'minecraft:beach', extraBiomes: [{ biome: 'minecraft:desert', zone: 'land' as const, temperature: 0.8, humidity: -0.6 }, { biome: 'mymod:frost', zone: 'ocean' as const, temperature: -0.8, humidity: 0 }] };
    const f = generateTerrain('worldforge:continents', 'wf:c', p);
    expect(Object.keys(f)).toEqual(expect.arrayContaining(['data/wf/worldgen/noise/c_caves.json', 'data/wf/worldgen/noise/c_temperature.json', 'data/wf/worldgen/noise/c_humidity.json']));
    const ns = f['data/wf/worldgen/noise_settings/c.json'] as any;
    expect(ns.noise_router.final_density.type).toBe('minecraft:min');
    expect(ns.noise_router.temperature.argument.noise).toBe('wf:c_temperature');
    expect(JSON.stringify(ns.surface_rule)).toContain('minecraft:deepslate');
    const biomes = (f['data/wf/dimension/c.json'] as any).generator.biome_source.biomes as { biome: string; parameters: { continentalness: number[] } }[];
    expect(new Set(biomes.map((b) => b.biome))).toEqual(new Set(['minecraft:ocean', 'mymod:frost', 'minecraft:beach', 'minecraft:forest', 'minecraft:desert']));
    // Zonas contíguas: oceano termina onde a transição começa.
    const t = p.islandThreshold, w = p.transitionWidth;
    expect(biomes.find((b) => b.biome === 'minecraft:beach')!.parameters.continentalness).toEqual([Math.round((t - w) * 1e6) / 1e6, Math.round((t + w) * 1e6) / 1e6]);
    expect(terrainReferencedIds('worldforge:continents', p).biomes).toContain('mymod:frost');
    const s = previewTerrain('worldforge:continents', 'wf:c', p, { centerX: 0, centerZ: 0, size: 4096, step: 64 });
    expect(s.biomePalette.length).toBeGreaterThan(2);
  });

  it('plano sem relevo e flutuante sem oceano/piso', () => {
    const flat = generateTerrain('worldforge:flat', 'wf:f', terrainDefaults('worldforge:flat'));
    expect(JSON.stringify(flat)).not.toContain('"noise":"wf:f_terrain"');
    const fl = generateTerrain('worldforge:floating_islands', 'wf:s', terrainDefaults('worldforge:floating_islands'));
    const ns = fl['data/wf/worldgen/noise_settings/s.json'] as any;
    expect(ns.sea_level).toBe(-64);
    expect(ns.noise_router.final_density.argument1.argument1.y_scale).toBeGreaterThan(0);
    expect(validateTerrain('worldforge:floating_islands', { ...terrainDefaults('worldforge:floating_islands'), floatingAltitude: 300 })).not.toEqual([]);
  });
});
