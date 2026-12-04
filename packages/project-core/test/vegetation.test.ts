import { describe, expect, it } from 'vitest';
import { generateVegetationFeatures, newVegetation, validateVegetation } from '@worldforge/worldgen';
import { addBiome, aiContextExport, buildResources, createProject, deltaExport, moddedRefs, parseProject, serializeProject, setVegetationField, validateProject, withVegetation } from '../src';

const proj = () => addBiome(createProject({ id: 'v', name: 'V', namespace: 'wf_v' }), 'wf_v:grove');

describe('vegetação 0.6.2', () => {
  it('árvore: minecraft:tree com placers nativos, suporte e superfície', () => {
    const t = { ...newVegetation('tree', 'birch', 'Bétula'), count: 3 };
    t.tree = { ...t.tree!, trunk: 'minecraft:birch_log[axis=y]', foliagePlacer: 'spruce_foliage_placer', foliageHeight: 4 };
    const f = generateVegetationFeatures('wf_v', t);
    const cf = f['data/wf_v/worldgen/configured_feature/veg_birch.json'] as any;
    expect(cf.type).toBe('minecraft:tree');
    expect(cf.config.trunk_provider).toEqual({ type: 'minecraft:simple_state_provider', state: { Name: 'minecraft:birch_log', Properties: { axis: 'y' } } });
    expect(cf.config.trunk_placer).toEqual({ type: 'minecraft:straight_trunk_placer', base_height: 4, height_rand_a: 2, height_rand_b: 0 });
    expect(cf.config.foliage_placer).toEqual({ type: 'minecraft:spruce_foliage_placer', radius: 2, offset: 0, trunk_height: 4 });
    expect(Object.keys(cf.config).sort()).toEqual(['decorators', 'dirt_provider', 'foliage_placer', 'foliage_provider', 'force_dirt', 'ignore_vines', 'minimum_size', 'trunk_placer', 'trunk_provider']);
    const pf = f['data/wf_v/worldgen/placed_feature/veg_birch.json'] as any;
    expect(pf.placement.map((x: any) => x.type)).toEqual(['minecraft:count', 'minecraft:in_square', 'minecraft:surface_water_depth_filter', 'minecraft:heightmap', 'minecraft:block_predicate_filter', 'minecraft:biome']);
    expect(pf.placement[4].predicate).toEqual({ type: 'minecraft:matching_blocks', offset: [0, -1, 0], blocks: '#minecraft:dirt' });
    const acacia = generateVegetationFeatures('wf_v', { ...t, tree: { ...t.tree!, foliagePlacer: 'acacia_foliage_placer' } })['data/wf_v/worldgen/configured_feature/veg_birch.json'] as any;
    expect(acacia.config.foliage_placer).toEqual({ type: 'minecraft:acacia_foliage_placer', radius: 2, offset: 0 });
    expect(validateVegetation({ ...t, tree: { ...t.tree!, baseHeight: 40, foliageRadius: 20 } }).map((i) => i.field)).toEqual(['tree.baseHeight', 'tree.foliageRadius']);
  });

  it('plantas, cogumelos, aquáticas e altitude', () => {
    const p = { ...newVegetation('plant', 'flowers', 'Flores'), support: ['minecraft:grass_block', '#minecraft:dirt'] };
    const cf = generateVegetationFeatures('wf_v', p)['data/wf_v/worldgen/configured_feature/veg_flowers.json'] as any;
    expect(cf.type).toBe('minecraft:random_patch');
    expect(cf.config.feature.feature.config.to_place.type).toBe('minecraft:weighted_state_provider');
    expect(cf.config.feature.placement[0].predicate.predicates[1].type).toBe('minecraft:any_of');
    const huge = { ...newVegetation('mushroom', 'shroom', 'C'), mushroom: { form: 'huge_brown' as const, cap: 'minecraft:brown_mushroom_block', stem: 'minecraft:mushroom_stem', radius: 3 } };
    expect((generateVegetationFeatures('wf_v', huge)['data/wf_v/worldgen/configured_feature/veg_shroom.json'] as any)).toEqual({ type: 'minecraft:huge_brown_mushroom', config: { cap_provider: { type: 'minecraft:simple_state_provider', state: { Name: 'minecraft:brown_mushroom_block' } }, stem_provider: { type: 'minecraft:simple_state_provider', state: { Name: 'minecraft:mushroom_stem' } }, foliage_radius: 3 } });
    const kelp = { ...newVegetation('aquatic', 'kelp', 'K'), aquatic: { form: 'kelp' as const, probability: 0, pickles: 0 } };
    const kf = generateVegetationFeatures('wf_v', kelp);
    expect(kf['data/wf_v/worldgen/configured_feature/veg_kelp.json']).toEqual({ type: 'minecraft:kelp', config: {} });
    expect((kf['data/wf_v/worldgen/placed_feature/veg_kelp.json'] as any).placement.find((x: any) => x.type === 'minecraft:heightmap').heightmap).toBe('OCEAN_FLOOR_WG');
    const alt = generateVegetationFeatures('wf_v', { ...p, altitude: { minY: 80, maxY: 140 } })['data/wf_v/worldgen/placed_feature/veg_flowers.json'] as any;
    expect(alt.placement.map((x: any) => x.type)).toEqual(['minecraft:rarity_filter', 'minecraft:in_square', 'minecraft:height_range', 'minecraft:environment_scan', 'minecraft:biome']);
  });

  it('injeção em VEGETAL_DECORATION preservando features; externos via modifier global; reuso; exports', () => {
    let q = proj();
    const path = 'data/wf_v/worldgen/biome/grove.json';
    q.resources[path] = { ...(q.resources[path] as object), features: [[], [], [], [], [], [], [], [], [], ['minecraft:trees_plains']] };
    q = withVegetation(q, [{ ...newVegetation('tree', 'oak', 'Carvalho'), biomes: ['wf_v:grove', 'minecraft:plains'] }, { ...newVegetation('reuse', 'fl', 'Flores'), reuse: 'coolmod:glow_flowers', biomes: ['wf_v:grove'] }, { ...newVegetation('plant', 'off', 'Off'), enabled: false, biomes: ['wf_v:grove'] }]);
    const res = buildResources(q);
    expect(JSON.parse(res[path]).features[9]).toEqual(['minecraft:trees_plains', 'wf_v:veg_oak', 'coolmod:glow_flowers']);
    expect((q.resources[path] as any).features[9]).toEqual(['minecraft:trees_plains']);
    expect(JSON.parse(res['data/wf_v/neoforge/biome_modifier/veg_oak.json'])).toEqual({ type: 'neoforge:add_features', biomes: ['minecraft:plains'], features: 'wf_v:veg_oak', step: 'vegetal_decoration' });
    expect(res['data/wf_v/worldgen/configured_feature/veg_off.json']).toBeUndefined();
    expect(validateProject(q).some((i) => i.message.includes('alcance GLOBAL em minecraft:plains'))).toBe(true);
    expect(moddedRefs(q).map((r) => r.id)).toContain('coolmod:glow_flowers');
    expect(JSON.parse(aiContextExport(q)['manifest.json'] as string).ids.vegetation.map((x: any) => x.feature)).toEqual(['wf_v:veg_oak', 'coolmod:glow_flowers']);
    const d = deltaExport(proj(), q);
    expect(d.operations.map((o) => `${o.op} ${o.path}`)).toContain('add data/wf_v/worldgen/placed_feature/veg_oak.json');
    const r = setVegetationField(setVegetationField(q, 'veg:oak:tree:trunk', 'coolmod:palm_log'), 'veg:oak:support', 'minecraft:sand');
    expect((r.modules.vegetation as any).items[0].tree.trunk).toBe('coolmod:palm_log');
    expect((r.modules.vegetation as any).items[0].support).toEqual(['#minecraft:dirt', 'minecraft:sand']);
    expect(parseProject(serializeProject(q))).toEqual(q);
  });
});
