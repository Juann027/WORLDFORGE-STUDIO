import { describe, expect, it } from 'vitest';
import { columnBands, generateTerrain, materialAt, newLayerId, previewTerrain, terrainDefaults, terrainReferencedIds, validateTerrain, type MaterialLayer } from '../src';

const L = (o: Partial<MaterialLayer>): MaterialLayer => ({ id: 'layer-1', name: 'x', block: 'minecraft:andesite', enabled: true, mode: 'absolute', offset: 0, thickness: 3, fromY: 20, toY: 30, ...o });
const rule = (type: Parameters<typeof generateTerrain>[0], p: ReturnType<typeof terrainDefaults>) => (generateTerrain(type, 'wf:d', p)['data/wf/worldgen/noise_settings/d.json'] as any).surface_rule;

describe('camadas de material', () => {
  it('sem camadas ou com todas desligadas: regras idênticas às anteriores', () => {
    const p = terrainDefaults('worldforge:ocean_islands');
    const base = JSON.stringify(rule('worldforge:ocean_islands', p));
    expect(JSON.stringify(rule('worldforge:ocean_islands', { ...p, layers: [L({ enabled: false })] }))).toBe(base);
  });

  it('precedência: bedrock > praia/fundo > camadas na ordem > topo/subsuperfície > profunda; regras 1.21.1 válidas', () => {
    const p = { ...terrainDefaults('worldforge:continents'), caves: true, layers: [L({ id: 'top', mode: 'surface', block: 'mymod:moss[snowy=false]', offset: 0, thickness: 2 }), L({ id: 'band', block: 'minecraft:terracotta', fromY: 65, toY: 75 }), L({ id: 'mid', mode: 'surface', offset: 5, thickness: 4, block: 'minecraft:clay' })] };
    const seq = rule('worldforge:continents', p).sequence as any[];
    expect(seq[0].then_run.result_state.Name).toBe('minecraft:bedrock');
    expect(seq[1].then_run.if_true.type).toBe('minecraft:not'); // praia/fundo preservados antes das camadas
    expect(seq[3].if_true.type).toBe('minecraft:above_preliminary_surface'); // camada do topo não pinta chão de caverna
    expect(seq[3].then_run.then_run.result_state).toEqual({ Name: 'mymod:moss', Properties: { snowy: 'false' } });
    expect(seq[4].if_true).toMatchObject({ type: 'minecraft:y_above', anchor: { absolute: 65 } });
    expect(seq[4].then_run.if_true.invert.anchor.absolute).toBe(76);
    expect(seq[5].if_true.offset).toBe(8);
    expect(seq[5].then_run.if_true.invert.offset).toBe(4);
    expect(seq.at(-1).if_true.random_name).toBe('wf:d_deep');
    // Modelo TS: mesma precedência.
    expect(materialAt('worldforge:continents', p, 80, 80)).toBe('mymod:moss');
    expect(materialAt('worldforge:continents', p, 100, 94)).toBe('minecraft:clay');
    expect(materialAt('worldforge:continents', p, 80, 70)).toBe('minecraft:terracotta');
    expect(materialAt('worldforge:continents', p, 70, 70)).toBe('mymod:moss'); // relativa listada antes vence o estrato
    expect(materialAt('worldforge:continents', p, 40, 40)).toBe('minecraft:gravel'); // fundo do mar preservado
    expect(materialAt('worldforge:continents', p, 80, -30)).toBe('minecraft:deepslate');
    expect(materialAt('worldforge:continents', p, 80, -64)).toBe('minecraft:bedrock');
    expect(columnBands('worldforge:continents', p, 80)[0]).toEqual({ block: 'mymod:moss', fromY: 79, toY: 80 });
    expect(terrainReferencedIds('worldforge:continents', p).blocks).toEqual(expect.arrayContaining(['mymod:moss', 'minecraft:terracotta', 'minecraft:clay']));
    const s = previewTerrain('worldforge:continents', 'wf:d', p, { centerX: 0, centerZ: 0, size: 2048, step: 64 });
    expect(s.surfacePalette).toContain('mymod:moss');
  });

  it('validação e IDs estáveis', () => {
    const p = terrainDefaults('worldforge:flat');
    expect(validateTerrain('worldforge:flat', { ...p, layers: [L({}), L({ fromY: 10, toY: 5, block: 'Bad' })] }).filter((i) => i.field === 'layers')).toHaveLength(3);
    expect(newLayerId([L({ id: 'layer-1' }), L({ id: 'layer-3' })])).toBe('layer-2');
  });
});

describe('regras procedurais (0.4.2)', () => {
  it('condições AND, negação, mistura com fallback e ruídos gerados', () => {
    const layer = L({ id: 'layer-2', mode: 'surface', offset: 0, thickness: 1, block: 'minecraft:sand',
      conditions: [{ id: 'c1', type: 'biome', biomes: ['mymod:dunes'] }, { id: 'c2', type: 'noise', scale: 32, min: -0.2, max: 0.4, negate: true }, { id: 'c3', type: 'steep' }, { id: 'c4', type: 'y_range', fromY: 60, toY: 90 }],
      mix: { scale: 16, materials: [{ block: 'othermod:glass_sand', min: 0.3, max: 2 }] } });
    const p = { ...terrainDefaults('worldforge:flat'), layers: [layer] };
    expect(validateTerrain('worldforge:flat', p)).toEqual([]);
    const files = generateTerrain('worldforge:flat', 'wf:d', p);
    expect(files['data/wf/worldgen/noise/d_layer_2_c2.json']).toEqual({ firstOctave: -5, amplitudes: [1, 1, 0.5] });
    expect(files['data/wf/worldgen/noise/d_layer_2_mix.json']).toEqual({ firstOctave: -4, amplitudes: [1, 1, 0.5] });
    const r = (rule('worldforge:flat', p).sequence as any[])[1]; // após bedrock
    expect(r.if_true.type).toBe('minecraft:stone_depth');
    const biome = r.then_run;
    expect(biome.if_true).toEqual({ type: 'minecraft:biome', biome_is: ['mymod:dunes'] });
    expect(biome.then_run.if_true).toEqual({ type: 'minecraft:not', invert: { type: 'minecraft:noise_threshold', noise: 'wf:d_layer_2_c2', min_threshold: -0.2, max_threshold: 0.4 } });
    expect(biome.then_run.then_run.if_true.type).toBe('minecraft:steep');
    const mix = biome.then_run.then_run.then_run.then_run.then_run; // y_range → y_above/not → mistura
    expect(mix.sequence[0].if_true).toMatchObject({ type: 'minecraft:noise_threshold', noise: 'wf:d_layer_2_mix' });
    expect(mix.sequence.at(-1).result_state.Name).toBe('minecraft:sand');
    const ids = terrainReferencedIds('worldforge:flat', p);
    expect(ids.blocks).toContain('othermod:glass_sand');
    expect(ids.biomes).toContain('mymod:dunes');
    // Desligada: sem ruídos nem referências.
    const off = { ...p, layers: [{ ...layer, enabled: false }] };
    expect(Object.keys(generateTerrain('worldforge:flat', 'wf:d', off)).some((k) => k.includes('layer_2'))).toBe(false);
    expect(validateTerrain('worldforge:flat', { ...p, layers: [{ ...layer, conditions: [{ id: 'c1', type: 'noise', scale: 30, min: 1, max: 0 }] }] })).toHaveLength(1);
    // Modelo TS: y fora do intervalo → camada não se aplica.
    expect(materialAt('worldforge:flat', p, 100, 100, { x: 0, z: 0, biome: 'mymod:dunes', steep: true })).toBe('minecraft:grass_block');
  });
});
