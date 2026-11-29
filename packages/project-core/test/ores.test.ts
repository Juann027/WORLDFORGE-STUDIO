import { describe, expect, it } from 'vitest';
import { ORE_DEFAULTS, generateOreFeatures, injectOreFeature, oreAttemptProfile, validateOre, type OreDef } from '@worldforge/worldgen';
import { addBiome, aiContextExport, buildResources, createProject, deltaExport, effectiveDependencies, setOreField, validateProject } from '../src';

const ore = (o: Partial<OreDef>): OreDef => ({ id: 'ruby', name: 'Rubi', ...structuredClone(ORE_DEFAULTS), ...o });
const proj = (ores: OreDef[]) => { const p = addBiome(createProject({ id: 'o', name: 'O', namespace: 'wf_o' }), 'wf_o:crystal'); p.modules.ores = { ores }; return p; };

describe('minérios 0.5', () => {
  it('features nativas: ore + count/rarity/in_square/height_range/biome', () => {
    const f = generateOreFeatures('wf_o', ore({ rarity: 3, distribution: 'triangle', targets: [{ target: '#minecraft:stone_ore_replaceables', state: 'coolmod:ruby_ore[lit=false]' }, { target: 'minecraft:netherrack', state: 'minecraft:gold_block' }] }));
    const cf = f['data/wf_o/worldgen/configured_feature/ore_ruby.json'] as any;
    expect(cf.type).toBe('minecraft:ore');
    expect(cf.config.targets[0]).toEqual({ target: { predicate_type: 'minecraft:tag_match', tag: 'minecraft:stone_ore_replaceables' }, state: { Name: 'coolmod:ruby_ore', Properties: { lit: 'false' } } });
    expect(cf.config.targets[1].target).toEqual({ predicate_type: 'minecraft:block_match', block: 'minecraft:netherrack' });
    const pf = f['data/wf_o/worldgen/placed_feature/ore_ruby.json'] as any;
    expect(pf.placement.map((x: any) => x.type)).toEqual(['minecraft:count', 'minecraft:rarity_filter', 'minecraft:in_square', 'minecraft:height_range', 'minecraft:biome']);
    expect(pf.placement[3].height).toEqual({ type: 'minecraft:trapezoid', min_inclusive: { absolute: -24 }, max_inclusive: { absolute: 56 }, plateau: 0 });
    expect(validateOre(ore({ minY: 10, maxY: 0, size: 99 })).map((i) => i.field)).toEqual(['minY', 'size']);
    const prof = oreAttemptProfile(ore({ distribution: 'uniform', count: 8, minY: 0, maxY: 7 }), -2, 9);
    expect(prof.reduce((n, x) => n + x.w, 0)).toBeCloseTo(8);
  });

  it('injeção em UNDERGROUND_ORES sem duplicar; externos via biome modifier global; reuso', () => {
    const p = proj([ore({ biomes: ['wf_o:crystal', 'minecraft:desert'] }), ore({ id: 'dia', name: 'Diamante', reuse: 'minecraft:ore_diamond', biomes: ['wf_o:crystal'] }), ore({ id: 'off', enabled: false, biomes: ['wf_o:crystal'] })]);
    p.resources['data/wf_o/worldgen/biome/crystal.json'] = { ...(p.resources['data/wf_o/worldgen/biome/crystal.json'] as object), features: [[], ['minecraft:lake_lava_underground'], 'minecraft:x'], custom: 1 };
    const res = buildResources(p);
    const biome = JSON.parse(res['data/wf_o/worldgen/biome/crystal.json']);
    expect(biome.features).toEqual([[], ['minecraft:lake_lava_underground'], 'minecraft:x', [], [], [], ['wf_o:ore_ruby', 'minecraft:ore_diamond']]);
    expect(biome.custom).toBe(1);
    expect((p.resources['data/wf_o/worldgen/biome/crystal.json'] as any).features).toHaveLength(3); // projeto não mutado
    expect(JSON.parse(res['data/wf_o/neoforge/biome_modifier/ore_ruby.json'])).toEqual({ type: 'neoforge:add_features', biomes: ['minecraft:desert'], features: 'wf_o:ore_ruby', step: 'underground_ores' });
    expect(Object.keys(res).filter((k) => k.includes('ore_dia') || k.includes('ore_off'))).toEqual([]);
    expect(injectOreFeature({ features: [[], [], [], [], [], [], ['wf_o:ore_ruby']] }, 'wf_o:ore_ruby')).toEqual({ features: [[], [], [], [], [], [], ['wf_o:ore_ruby']] });
    expect(validateProject(p).some((i) => i.level === 'warning' && i.message.includes('GLOBAL'))).toBe(true);
    const ai = JSON.parse(String(aiContextExport(p)['manifest.json']));
    expect(ai.ids.ores[0]).toEqual({ id: 'ruby', feature: 'wf_o:ore_ruby', biomes: ['wf_o:crystal'], globalBiomes: ['minecraft:desert'] });
    expect(ai.ids.blocksUsed).toContain('minecraft:iron_ore');
  });

  it('paleta, dependências modded e delta', () => {
    let p = proj([ore({ biomes: ['wf_o:crystal'] })]);
    const base = structuredClone(p);
    p = setOreField(p, 'ore:ruby:state:0', 'coolmod:ruby_ore');
    p = setOreField(p, 'ore:ruby:target:1', '#othermod:hard_stone');
    p = setOreField(p, 'ore:ruby:biome', 'biomemod:caves');
    expect(effectiveDependencies(p).map((d) => d.id)).toEqual(expect.arrayContaining(['coolmod', 'othermod', 'biomemod']));
    const ops = deltaExport(base, p).operations.map((o) => `${o.op} ${o.path}`);
    expect(ops).toEqual(expect.arrayContaining(['modify data/wf_o/worldgen/configured_feature/ore_ruby.json', 'add data/wf_o/neoforge/biome_modifier/ore_ruby.json']));
  });
});
