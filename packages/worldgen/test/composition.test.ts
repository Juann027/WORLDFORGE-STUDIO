import { describe, expect, it } from 'vitest';
import { generateTerrain, terrainDefaults, newComponent, solidRuns, densityComponents, getAt, buildSurfaceRule, inspectSurfaceRule, insertSurfaceRule, moveSurfaceRule, buildCarver, CARVER_DEFAULTS, DensityEvaluator, inspectDensity, wrapDensity, validateTerrain, type TerrainParams } from '../src';

const NS = 'data/wf:demo/worldgen/noise_settings/demo.json'.replace('wf:demo', 'wf');
const gen = (p: TerrainParams) => generateTerrain('worldforge:ocean_islands', 'wf:demo', p);

describe('1.3 composição modular', () => {
  it('lista vazia = saída anterior byte a byte', () => {
    const p = terrainDefaults('worldforge:ocean_islands');
    const { components: _c, surfaceRules: _s, ...legacy } = p;
    expect(JSON.stringify(gen(p))).toBe(JSON.stringify(gen(legacy as TerrainParams)));
  });

  it('solo convencional + ilhas flutuantes coexistem (não é preset fixo)', () => {
    const p = terrainDefaults('worldforge:ocean_islands');
    p.components = [{ ...newComponent('floating'), yMin: 150, yMax: 230, density: 0.1 }];
    expect(validateTerrain('worldforge:ocean_islands', p)).toEqual([]);
    const out = gen(p);
    const fd = getAt(out[NS], ['noise_router', 'final_density']);
    expect((fd as { type: string }).type).toBe('minecraft:max');
    expect(out['data/wf/worldgen/noise/demo_c_floating_1.json']).toBeTruthy();
    const comps = densityComponents(fd).components;
    expect(comps.map((c) => c.kind)).toContain('floating');
    let both = 0;
    for (let x = 0; x < 1024; x += 32) { const r = solidRuns(fd, { seed: '1', noises: (id) => (out[`data/wf/worldgen/noise/${id.split(':')[1]}.json`] as never) }, x, 0, -64, 384, 2); if (r.some(([a]) => a < 60) && r.some(([a]) => a >= 140)) both++; }
    expect(both).toBeGreaterThan(0);
  });

  it('operações: interseção (cavernas) e subtração geram min nativo; faixas validadas', () => {
    const p = terrainDefaults('worldforge:ocean_islands');
    p.components = [newComponent('caverns'), { ...newComponent('band'), combine: 'subtract' }];
    const fd = getAt(gen(p)[NS], ['noise_router', 'final_density']) as { type: string };
    expect(fd.type).toBe('minecraft:min');
    p.components = [{ ...newComponent('band'), yMin: 200, yMax: 100 }];
    expect(validateTerrain('worldforge:ocean_islands', p).some((i) => i.field === 'components')).toBe(true);
  });

  it('surface rules extras: teto (faces inferiores) após a bedrock, reordenáveis', () => {
    const p = terrainDefaults('worldforge:ocean_islands');
    p.surfaceRules = [buildSurfaceRule('ceiling', { block: 'minecraft:purple_terracotta', depth: 1 })];
    const rule = getAt(gen(p)[NS], ['surface_rule']);
    const v = inspectSurfaceRule(rule);
    expect(v.children[1].label).toContain('teto');
    const moved = moveSurfaceRule(rule, [], 1, 0);
    expect(inspectSurfaceRule(moved).children[0].label).toContain('teto');
    const inserted = insertSurfaceRule(rule, [], 2, buildSurfaceRule('height_band', { block: 'minecraft:calcite', fromY: 100, toY: 140 }));
    expect(inspectSurfaceRule(inserted).children.length).toBe(v.children.length + 1);
  });
});

describe('1.3 density functions e carvers', () => {
  it('avaliador exato para aritmética/gradiente/spline; nós desconhecidos preservados', () => {
    const ev = new DensityEvaluator({ seed: '0' });
    expect(ev.eval({ type: 'minecraft:add', argument1: 1, argument2: { type: 'minecraft:y_clamped_gradient', from_y: 0, to_y: 100, from_value: 0, to_value: 1 } }, 0, 50, 0)).toBeCloseTo(1.5);
    expect(ev.eval({ type: 'minecraft:spline', spline: { coordinate: { type: 'minecraft:y_clamped_gradient', from_y: 0, to_y: 10, from_value: 0, to_value: 1 }, points: [{ location: 0, value: 0, derivative: 0 }, { location: 1, value: 2, derivative: 0 }] } }, 0, 10, 0)).toBeCloseTo(2);
    const unknown = { type: 'mymod:fancy', foo: 1 };
    expect(inspectDensity(unknown).known).toBe(false);
    const wrapped = wrapDensity({ type: 'minecraft:abs', argument: unknown }, ['argument'], 'minecraft:interpolated');
    expect(wrapped).toEqual({ type: 'minecraft:abs', argument: { type: 'minecraft:interpolated', argument: unknown } });
  });

  it('carvers cave/canyon com campos dos codecs 1.21.1', () => {
    const cave = buildCarver(CARVER_DEFAULTS['minecraft:cave']) as { type: string; config: Record<string, unknown> };
    expect(Object.keys(cave.config)).toEqual(['probability', 'y', 'yScale', 'lava_level', 'replaceable', 'horizontal_radius_multiplier', 'vertical_radius_multiplier', 'floor_level']);
    const canyon = buildCarver({ ...CARVER_DEFAULTS['minecraft:canyon'], verticalRotation: 0 }) as { config: { vertical_rotation: { min_inclusive: number; max_exclusive: number }; shape: Record<string, unknown> } };
    expect(canyon.config.vertical_rotation.max_exclusive).toBeGreaterThan(canyon.config.vertical_rotation.min_inclusive);
    expect(Object.keys(canyon.config.shape)).toEqual(['distance_factor', 'thickness', 'width_smoothness', 'horizontal_radius_factor', 'vertical_radius_default_factor', 'vertical_radius_center_factor']);
  });
});
