import { describe, expect, it } from 'vitest';
import { generateTerrain, newCaveGenerator, undergroundSection, type TerrainParams } from '@worldforge/worldgen';
import { applyUndergroundPreset, buildResources, createDimension, createProject, parseProject, serializeProject, validateProject, vegetationOf } from '../src';

const proj = () => { const p = createProject({ id: 'u', name: 'U', namespace: 'wf_u' }); p.dimensions = [createDimension('wf_u:deep', {}, 'worldforge:continents')]; return p; };
const params = (p: ReturnType<typeof proj>) => p.dimensions[0].preset.type === 'worldforge:imported' ? null! : (p.dimensions[0].preset.params as TerrainParams);

describe('Underground 0.8.2', () => {
  it('legado: sem geradores/aquífero/biomas subterrâneos a saída é a anterior (depth 0, aquifers off)', () => {
    const p = proj();
    const res = buildResources(p);
    const ns = JSON.parse(res['data/wf_u/worldgen/noise_settings/deep.json']);
    expect(ns.aquifers_enabled).toBe(false);
    expect(ns.noise_router.depth).toBe(0);
    expect(JSON.parse(res['data/wf_u/dimension/deep.json']).generator.biome_source.biomes.every((b: any) => b.parameters.depth === 0)).toBe(true);
    // projeto antigo (sem os campos novos) migra para os padrões
    const old = JSON.parse(serializeProject(p));
    for (const k of ['caveGenerators', 'aquifer', 'undergroundBiomes']) delete old.dimensions[0].preset.params[k];
    expect(buildResources(parseProject(JSON.stringify(old)))).toEqual(res);
  });

  it('preset Lush + Flooded: geradores, aquífero, multi_noise com depth sem lacunas e decorações no bioma', () => {
    let p = proj();
    p = applyUndergroundPreset(p, 'wf_u:deep', 'lush').project;
    const r = applyUndergroundPreset(p, 'wf_u:deep', 'flooded');
    p = r.project;
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const res = buildResources(p);
    const ns = JSON.parse(res['data/wf_u/worldgen/noise_settings/deep.json']);
    expect(ns.aquifers_enabled).toBe(true);
    expect(ns.noise_router.fluid_level_floodedness.argument2).toBe(0.5);
    expect(ns.noise_router.depth).toMatchObject({ type: 'minecraft:mul', argument2: 0.007813 });
    expect(JSON.stringify(ns.noise_router.final_density)).toContain('wf_u:deep_cave_lush_cheese1');
    expect(res['data/wf_u/worldgen/noise/deep_cave_flooded_spaghetti1_b.json']).toBeDefined();
    const biomes = JSON.parse(res['data/wf_u/dimension/deep.json']).generator.biome_source.biomes;
    const surf = biomes.filter((b: any) => !b.biome.endsWith('_cave')), cave = biomes.filter((b: any) => b.biome.endsWith('_cave'));
    expect(surf.every((b: any) => b.parameters.depth[0] === -2 && b.parameters.depth[1] === 0.1875)).toBe(true);
    expect(cave.every((b: any) => b.parameters.depth[0] === 0.1875 && b.parameters.depth[1] === 2 && b.parameters.continentalness[0] === -2)).toBe(true);
    expect(new Set(cave.map((b: any) => b.biome))).toEqual(new Set(['wf_u:lush_cave', 'wf_u:flooded_cave']));
    const lush = JSON.parse(res['data/wf_u/worldgen/biome/lush_cave.json']);
    expect(lush.features[9]).toEqual(expect.arrayContaining(['wf_u:veg_lush_moss_floor', 'wf_u:veg_lush_vines']));
    const flooded = JSON.parse(res['data/wf_u/worldgen/biome/flooded_cave.json']);
    expect(flooded.features[7]).toContain('wf_u:veg_flooded_lichen');
    expect(JSON.parse(res['data/wf_u/worldgen/configured_feature/veg_flooded_bed.json']).type).toBe('minecraft:waterlogged_vegetation_patch');
    const vines = JSON.parse(res['data/wf_u/worldgen/placed_feature/veg_lush_vines.json']).placement;
    expect(vines).toContainEqual({ type: 'minecraft:environment_scan', direction_of_search: 'up', max_steps: 12, target_condition: { type: 'minecraft:solid' }, allowed_search_condition: { type: 'minecraft:matching_blocks', blocks: 'minecraft:air' } });
    expect(JSON.parse(res['data/wf_u/worldgen/placed_feature/veg_lush_spore.json']).feature).toBe('minecraft:spore_blossom');
    expect(vegetationOf(p).filter((v) => v.kind === 'cave')).toHaveLength(7);
  });

  it('validação e corte vertical aproximado', () => {
    const p = proj(), pr = params(p);
    pr.caveGenerators = [newCaveGenerator('cheese', [], -56, 40), { ...newCaveGenerator('fissure', [], -100, 40), id: 'cheese1' }];
    pr.undergroundBiomes = [{ biome: 'bad id', minDepth: 0, temperature: 0, humidity: 0 }];
    const errs = validateProject(p).filter((i) => i.level === 'error').map((i) => i.message).join('\n');
    expect(errs).toMatch(/repetido/); expect(errs).toMatch(/bedrock/); expect(errs).toMatch(/profundidade 1..256/);
    pr.caveGenerators = [newCaveGenerator('cheese', [], -56, 40)];
    pr.undergroundBiomes = [{ biome: 'wf_u:a', minDepth: 16, temperature: 0, humidity: 0 }, { biome: 'wf_u:b', minDepth: 64, temperature: 0, humidity: 0 }];
    const s = undergroundSection('worldforge:continents', pr, 0, -256, 128, 4, 4)!;
    const cells = [...s.cells];
    expect(cells.filter((c) => c === 1 || c === 2).length).toBeGreaterThan(0);
    expect(new Set([...s.band].filter((b) => b >= 0))).toEqual(new Set([0, 1]));
    expect(Object.keys(generateTerrain('worldforge:continents', 'wf_u:deep', pr))).toContain('data/wf_u/worldgen/noise/deep_cave_cheese1.json');
  });
});
