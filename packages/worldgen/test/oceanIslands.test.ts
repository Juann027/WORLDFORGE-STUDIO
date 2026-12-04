import { describe, expect, it } from 'vitest';
import { OCEAN_ISLANDS_DEFAULTS, generateOceanIslands, mergePreserving, previewOceanIslands, validateOceanIslands, compareSamples } from '../src';

describe('ocean_islands', () => {
  it('gera os 4 recursos 1.21.1 com referências consistentes', () => {
    const files = generateOceanIslands('wf:islands', OCEAN_ISLANDS_DEFAULTS);
    expect(Object.keys(files)).toEqual([
      'data/wf/dimension/islands.json', 'data/wf/dimension_type/islands.json',
      'data/wf/worldgen/noise/islands_islands.json', 'data/wf/worldgen/noise_settings/islands.json',
    ]);
    const dim = files['data/wf/dimension/islands.json'] as any;
    const ns = files['data/wf/worldgen/noise_settings/islands.json'] as any;
    expect(dim.type).toBe('wf:islands');
    expect(dim.generator.settings).toBe('wf:islands');
    expect(ns.noise_router.continents.argument.noise).toBe('wf:islands_islands');
    expect(Object.keys(ns.noise_router)).toHaveLength(15);
    expect(ns.sea_level).toBe(63);
    expect(ns.default_fluid).toEqual({ Name: 'minecraft:water', Properties: { level: '0' } });
  });

  it('é determinístico e o preview respeita seed', () => {
    const req = { centerX: 0, centerZ: 0, size: 256, step: 8 };
    const a = previewOceanIslands('wf:islands', OCEAN_ISLANDS_DEFAULTS, req);
    const b = previewOceanIslands('wf:islands', OCEAN_ISLANDS_DEFAULTS, req);
    const c = previewOceanIslands('wf:islands', { ...OCEAN_ISLANDS_DEFAULTS, seed: '42' }, req);
    expect(a.source).toBe('approximate');
    expect(a.width).toBe(32);
    expect(a.heights).toEqual(b.heights);
    expect(a.heights).not.toEqual(c.heights);
    expect(compareSamples(a, b)!.meanAbsHeightDiff).toBe(0);
    expect(Math.min(...a.heights)).toBeGreaterThanOrEqual(63 - 28);
  });

  it('valida parâmetros', () => {
    expect(validateOceanIslands(OCEAN_ISLANDS_DEFAULTS)).toEqual([]);
    const bad = validateOceanIslands({ ...OCEAN_ISLANDS_DEFAULTS, height: 200, surfaceBlock: 'Grass' });
    expect(bad.map((i) => i.field)).toEqual(['height', 'surfaceBlock']);
  });

  it('merge preserva campos desconhecidos e a ordem original', () => {
    const merged = mergePreserving({ custom: 1, sea_level: 10, nested: { keep: true, x: 1 } }, { sea_level: 63, nested: { x: 2 }, add: 'n' });
    expect(merged).toEqual({ custom: 1, sea_level: 63, nested: { keep: true, x: 2 }, add: 'n' });
    expect(Object.keys(merged as object)).toEqual(['custom', 'sea_level', 'nested', 'add']);
  });
});
