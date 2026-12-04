import { describe, expect, it } from 'vitest';
import { DIMENSION_TYPE_PRESETS, buildDimensionType, validateDimensionTypeJson } from '@worldforge/worldgen';
import { applyDimensionTypePreset, buildResources, createDimension, createOwnDimensionType, createProject, dimensionTypeUsers, duplicateDimensionType, parseProject, registerImportedDimensions, serializeProject, setDimensionTypeField, validateProject } from '../src';

const proj = () => { const p = createProject({ id: 'd', name: 'D', namespace: 'wf_d' }); p.dimensions = [createDimension('wf_d:main', {}, 'worldforge:continents')]; return p; };
const J = (r: Record<string, string>, k: string) => JSON.parse(r[k]);
const DT = 'data/wf_d/dimension_type/main.json';

describe('Dimension Properties 0.8.4', () => {
  it('legado: sem overrides o dimension_type é o anterior; projeto antigo migra idêntico', () => {
    const p = proj();
    const res = buildResources(p);
    expect(J(res, DT)).toEqual({ ultrawarm: false, natural: true, coordinate_scale: 1.0, has_skylight: true, has_ceiling: false, ambient_light: 0.0,
      monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 0, max_inclusive: 7 }, monster_spawn_block_light_limit: 0,
      piglin_safe: false, bed_works: true, respawn_anchor_works: false, has_raids: true, logical_height: 384, min_y: -64, height: 384,
      infiniburn: '#minecraft:infiniburn_overworld', effects: 'minecraft:overworld' });
    const old = JSON.parse(serializeProject(p)); delete old.dimensions[0].preset.params.dimensionType;
    expect(buildResources(parseProject(JSON.stringify(old)))).toEqual(res);
    for (const pr of Object.values(DIMENSION_TYPE_PRESETS)) expect(validateDimensionTypeJson(buildDimensionType(-64, 384, pr.values))).toEqual([]);
  });

  it('preset de terreno: presets só mudam o dimension_type; min_y/height do terreno; validação = limites do codec', () => {
    let p = proj();
    const before = buildResources(p);
    p = applyDimensionTypePreset(p, 'wf_d:main', 'nether');
    const res = buildResources(p);
    const t = J(res, DT);
    expect(Object.keys(t)[0]).toBe('fixed_time');
    expect(t).toMatchObject({ fixed_time: 18000, ultrawarm: true, coordinate_scale: 8, has_ceiling: true, monster_spawn_light_level: 7, effects: 'minecraft:the_nether', min_y: -64, height: 384, logical_height: 384 });
    for (const k of Object.keys(before)) if (k !== DT) expect(res[k]).toBe(before[k]);
    p = setDimensionTypeField(p, 'wf_d:main', 'fixed_time', undefined);
    p = setDimensionTypeField(p, 'wf_d:main', 'height', 256);
    expect(J(buildResources(p), DT)).not.toHaveProperty('fixed_time');
    expect(J(buildResources(p), 'data/wf_d/worldgen/noise_settings/main.json').noise.height).toBe(256);
    expect(J(buildResources(p), DT).height).toBe(256);
    for (const [k, v] of [['monster_spawn_light_level', 16], ['infiniburn', 'minecraft:x'], ['coordinate_scale', 0], ['logical_height', 999], ['fixed_time', 1.5]] as const) {
      const q = setDimensionTypeField(p, 'wf_d:main', k, v);
      expect(validateProject(q).filter((i) => i.level === 'error').map((i) => i.message).join()).toContain(k);
    }
  });

  it('importada: campos ausentes, sincronia de altura, compartilhamento, duplicação e desconhecidos preservados', () => {
    const p = createProject({ id: 'i', name: 'I', namespace: 'wf_i' });
    p.dimensions = [];
    const dim = (t: string) => ({ type: t, generator: { type: 'minecraft:noise', settings: 'mod:deep', biome_source: { type: 'minecraft:fixed', biome: 'minecraft:plains' } } });
    p.resources['data/mod/dimension/a.json'] = dim('mod:shared');
    p.resources['data/mod/dimension/b.json'] = dim('mod:shared');
    p.resources['data/mod/dimension/c.json'] = dim('minecraft:overworld');
    p.resources['data/mod/dimension_type/shared.json'] = { ...buildDimensionType(-64, 384, {}), effects: undefined, mod_extra: { keep: 1 } };
    delete (p.resources['data/mod/dimension_type/shared.json'] as Record<string, unknown>).effects;
    p.resources['data/mod/worldgen/noise_settings/deep.json'] = { sea_level: 63, noise: { min_y: -64, height: 384, size_horizontal: 1, size_vertical: 2 }, unknown_field: true };
    registerImportedDimensions(p);
    expect(dimensionTypeUsers(p, 'mod:shared')).toEqual(['mod:a', 'mod:b']);
    expect(validateProject(p).some((i) => i.level === 'warning' && i.message.includes('compartilhado'))).toBe(true);
    // campo opcional ausente pode ser adicionado; altura sincroniza com o noise_settings
    let q = setDimensionTypeField(p, 'mod:a', 'effects', 'minecraft:the_end');
    q = setDimensionTypeField(q, 'mod:a', 'min_y', -128);
    expect(q.resources['data/mod/dimension_type/shared.json']).toMatchObject({ effects: 'minecraft:the_end', min_y: -128, mod_extra: { keep: 1 } });
    expect(q.resources['data/mod/worldgen/noise_settings/deep.json']).toMatchObject({ noise: { min_y: -128, height: 384 }, unknown_field: true });
    // duplicação: só a dimensão a passa a usar a cópia; b continua no original
    const dup = duplicateDimensionType(q, 'mod:a');
    expect(dup.typeId).toBe('mod:a_type');
    q = setDimensionTypeField(dup.project, 'mod:a', 'fixed_time', 18000);
    expect(q.resources['data/mod/dimension/a.json']).toMatchObject({ type: 'mod:a_type' });
    expect(q.resources['data/mod/dimension_type/a_type.json']).toMatchObject({ fixed_time: 18000, mod_extra: { keep: 1 } });
    expect(q.resources['data/mod/dimension_type/shared.json']).not.toHaveProperty('fixed_time');
    expect(dimensionTypeUsers(q, 'mod:shared')).toEqual(['mod:b']);
    // presets não tocam altura nem noise_settings
    const pre = applyDimensionTypePreset(q, 'mod:b', 'end');
    expect(pre.resources['data/mod/dimension_type/shared.json']).toMatchObject({ fixed_time: 6000, effects: 'minecraft:the_end', min_y: -128, logical_height: 384, mod_extra: { keep: 1 } });
    expect(pre.resources['data/mod/worldgen/noise_settings/deep.json']).toEqual(q.resources['data/mod/worldgen/noise_settings/deep.json']);
    // tipo externo (vanilla): cria um próprio com a altura do noise_settings
    const own = createOwnDimensionType(pre, 'mod:c');
    expect(own.typeId).toBe('wf_i:c');
    expect(own.project.resources['data/wf_i/dimension_type/c.json']).toMatchObject({ min_y: -128, height: 384, effects: 'minecraft:overworld' });
    expect(validateProject(own.project).filter((i) => i.level === 'error')).toEqual([]);
  });
});
