import { describe, expect, it } from 'vitest';
import { ReliefApprox, biomeRows, generateTerrain, nearestRow, newCaveGenerator, newReliefModifier, previewTerrain, type TerrainParams } from '@worldforge/worldgen';
import { buildResources, createDimension, createProject, parseProject, serializeProject, switchTerrainPreset, validateProject, type TerrainDimension } from '../src';

const proj = (type: 'worldforge:continents' | 'worldforge:floating_islands' | 'worldforge:flat' = 'worldforge:continents') => { const p = createProject({ id: 'r', name: 'R', namespace: 'wf_r' }); p.dimensions = [createDimension('wf_r:land', {}, type)]; return p; };
const params = (p: ReturnType<typeof proj>) => (p.dimensions[0].preset as { params: TerrainParams }).params;
const req = { centerX: 0, centerZ: 0, size: 1024, step: 16 };

describe('Advanced Terrain 0.8.3', () => {
  it('legado: projeto sem relief/climate migra e gera saída idêntica', () => {
    const p = proj();
    params(p).undergroundBiomes = [{ biome: 'minecraft:lush_caves', minDepth: 24, temperature: 0, humidity: 0 }];
    const res = buildResources(p);
    const old = JSON.parse(serializeProject(p));
    delete old.dimensions[0].preset.params.relief; delete old.dimensions[0].preset.params.climate;
    expect(buildResources(parseProject(JSON.stringify(old)))).toEqual(res);
    expect(Object.keys(res).some((k) => k.includes('density_function'))).toBe(false);
  });

  it('modificadores: cadeia de density functions, composição efetiva, cavernas/bedrock preservados', () => {
    const p = proj(), pr = params(p);
    const before = previewTerrain('worldforge:continents', 'wf_r:land', pr, req).heights;
    pr.caveGenerators = [newCaveGenerator('cheese', [], -56, 40)];
    pr.relief = [newReliefModifier('hills', []), newReliefModifier('ridges', []), newReliefModifier('plateaus', []), { ...newReliefModifier('cracks', []), enabled: false }];
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const res = buildResources(p);
    const fn = (id: string) => JSON.parse(res[`data/wf_r/worldgen/density_function/land/relief_${id}.json`]);
    expect(fn('hills1').type).toBe('minecraft:cache_2d');
    expect(JSON.stringify(fn('ridges1'))).toContain('"wf_r:land/relief_hills1"');
    // plateaus = max: Δ = máscara · max(h - total, 0) sobre o acumulado anterior
    expect(JSON.stringify(fn('plateaus1'))).toMatch(/minecraft:max.*wf_r:land\/relief_ridges1/);
    expect(res['data/wf_r/worldgen/density_function/land/relief_cracks1.json']).toBeUndefined();
    expect(res['data/wf_r/worldgen/noise/land_relief_ridges1_m.json']).toBeDefined();
    const ns = JSON.parse(res['data/wf_r/worldgen/noise_settings/land.json']);
    const fd = JSON.stringify(ns.noise_router.final_density);
    expect(fd).toContain('wf_r:land/relief_plateaus1');
    expect(fd).toContain('wf_r:land_cave_cheese1');
    expect(ns.noise_router.continents.type).toBe('minecraft:cache_2d');
    expect(JSON.stringify(ns.surface_rule)).toContain('minecraft:bedrock');
    const after = previewTerrain('worldforge:continents', 'wf_r:land', pr, req).heights;
    expect(after.filter((h, i) => h !== before[i]).length).toBeGreaterThan(after.length / 4);
    // máscara de terra: no oceano profundo (s ≪ limiar) o deslocamento é nulo; transição gradual entre 0 e 1
    const ra = new ReliefApprox(pr.seed, [{ ...newReliefModifier('hills', []), region: 'land', blend: 0.2 }], { threshold: pr.islandThreshold });
    expect(ra.offset(100, 100, pr.islandThreshold - 0.5)).toBe(0);
    const full = ra.offset(100, 100, pr.islandThreshold + 0.5), half = ra.offset(100, 100, pr.islandThreshold + 0.1);
    expect(Math.abs(half)).toBeCloseTo(Math.abs(full) / 2, 5);
    // presets: modificadores sobrevivem à troca; flutuantes os ignoram
    const sw = switchTerrainPreset(p.dimensions[0] as TerrainDimension, 'worldforge:mountains');
    expect(sw.preset.params.relief).toHaveLength(4);
    const fl = generateTerrain('worldforge:floating_islands', 'wf_r:f', { ...params(proj('worldforge:floating_islands')), relief: pr.relief });
    expect(Object.keys(fl).some((k) => k.includes('relief'))).toBe(false);
  });

  it('clima avançado: router, escalas independentes, intervalos por bioma e biomas subterrâneos preservados', () => {
    const p = proj(), pr = params(p);
    pr.undergroundBiomes = [{ biome: 'minecraft:dripstone_caves', minDepth: 32, temperature: 0, humidity: 0 }];
    pr.extraBiomes = [
      { biome: 'minecraft:desert', zone: 'land', temperature: 0.6, humidity: -0.6 },
      { biome: 'minecraft:badlands', zone: 'land', temperature: 0, humidity: 0, intervals: { erosion: [0.2, 2], weirdness: [-2, 2] } },
    ];
    pr.climate = { ...pr.climate, enabled: true, erosion: { scale: 256, amplitude: 1.5, shift: 0.1 } };
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const res = buildResources(p);
    const r = JSON.parse(res['data/wf_r/worldgen/noise_settings/land.json']).noise_router;
    expect(r.erosion).toMatchObject({ type: 'minecraft:add', argument2: 0.1, argument1: { type: 'minecraft:mul', argument2: 1.5, argument1: { argument: { noise: 'wf_r:land_erosion', xz_scale: 0.25 } } } });
    expect(r.ridges.argument.noise).toBe('wf_r:land_weirdness');
    expect(r.temperature.argument.xz_scale).toBe(0.083333);
    expect(r.depth.type).toBe('minecraft:mul');
    expect(res['data/wf_r/worldgen/noise/land_weirdness.json']).toBeDefined();
    const rows = JSON.parse(res['data/wf_r/dimension/land.json']).generator.biome_source.biomes;
    const bad = rows.filter((b: any) => b.biome === 'minecraft:badlands');
    expect(bad).toHaveLength(1);
    expect(bad[0].parameters).toMatchObject({ erosion: [0.2, 2], offset: 0, depth: [-2, 0.25] });
    expect(rows.filter((b: any) => b.biome !== 'minecraft:badlands').every((b: any) => b.parameters.offset === 0.02)).toBe(true);
    expect(rows.some((b: any) => b.biome === 'minecraft:dripstone_caves' && b.parameters.depth[0] === 0.25)).toBe(true);
    // seleção = fitness do multi_noise: dentro da caixa vence o explícito; fora, a partição; subterrâneo continua
    const br = biomeRows('worldforge:continents', pr);
    const pt = { temperature: 0, humidity: 0, continentalness: 1, erosion: 0, weirdness: 0, depth: 0 };
    expect(nearestRow(br, { ...pt, erosion: 0.5 })).toBe('minecraft:badlands');
    expect(nearestRow(br, { ...pt, erosion: -0.5 })).not.toBe('minecraft:badlands');
    expect(nearestRow(br, { ...pt, erosion: 0.5, depth: 0.6 })).toBe('minecraft:dripstone_caves');
    const s = previewTerrain('worldforge:continents', 'wf_r:land', pr, req);
    expect(s.climate?.erosion).toHaveLength(s.heights.length);
    expect(s.biomePalette).toContain('minecraft:badlands');
    // desligado = legado (intervalos ignorados, sem erosion/weirdness)
    pr.climate.enabled = false;
    const leg = buildResources(p);
    expect(leg['data/wf_r/worldgen/noise/land_erosion.json']).toBeUndefined();
    expect(JSON.parse(leg['data/wf_r/dimension/land.json']).generator.biome_source.biomes.every((b: any) => b.parameters.offset === 0)).toBe(true);
  });

  it('validação', () => {
    const p = proj('worldforge:flat'), pr = params(p);
    pr.relief = [{ ...newReliefModifier('hills', []), region: 'land' }, { ...newReliefModifier('valleys', []), id: 'hills1', amplitude: 999 }];
    pr.climate = { ...pr.climate, enabled: true, humidity: { scale: 10, amplitude: 1, shift: 0 } };
    pr.extraBiomes = [{ biome: 'minecraft:desert', zone: 'land', temperature: 0, humidity: 0, intervals: { erosion: [1, -1] } }];
    const errs = validateProject(p).filter((i) => i.level === 'error').map((i) => i.message).join('\n');
    expect(errs).toMatch(/região indisponível/); expect(errs).toMatch(/repetido/); expect(errs).toMatch(/amplitude 0..256/);
    expect(errs).toMatch(/humidity: escala/); expect(errs).toMatch(/intervalo erosion/);
  });
});
