import { describe, expect, it } from 'vitest';
import { SPAWN_DEFAULTS, addBiome, aiContextExport, buildResources, createProject, deltaExport, effectiveDependencies, parseProject, removeBiomeSpawn, serializeProject, setSpawnField, validateProject, withSpawnRules, type SpawnRule } from '../src';

const rule = (o: Partial<SpawnRule>): SpawnRule => ({ id: 'r', name: 'R', entity: 'minecraft:fox', ...structuredClone(SPAWN_DEFAULTS), ...o });
const path = 'data/wf_m/worldgen/biome/glade.json';
const proj = () => {
  const p = addBiome(createProject({ id: 'm', name: 'M', namespace: 'wf_m' }), 'wf_m:glade');
  p.resources[path] = { ...(p.resources[path] as object), spawners: { creature: [{ type: 'minecraft:sheep', weight: 12, minCount: 4, maxCount: 4 }, { type: 'minecraft:cow', weight: 8, minCount: 4, maxCount: 4, extra: 1 }], ambient: [{ type: 'minecraft:bat', weight: 10, minCount: 8, maxCount: 8 }], custom_cat: 'x' }, spawn_costs: { 'minecraft:cow': { energy_budget: 0.1, charge: 0.5 } }, custom: true };
  return p;
};

describe('mob spawns 0.7', () => {
  it('biomas do projeto: adiciona/substitui por categoria, custos, remoções; preserva o resto', () => {
    const p = withSpawnRules(proj(), [
      rule({ id: 'fox', biomes: ['wf_m:glade'], weight: 20, minCount: 2, maxCount: 3, cost: { energyBudget: 0.12, charge: 0.7 } }),
      rule({ id: 'cow', entity: 'minecraft:cow', biomes: ['wf_m:glade'], weight: 2, minCount: 1, maxCount: 2 }),
      rule({ id: 'zomb', entity: 'minecraft:zombie', category: 'monster', biomes: ['wf_m:glade'], weight: 95, minCount: 4, maxCount: 4 }),
      rule({ id: 'nosheep', mode: 'remove', entity: 'minecraft:sheep', biomes: ['wf_m:glade'] }),
      rule({ id: 'off', enabled: false, entity: 'minecraft:pig', biomes: ['wf_m:glade'] }),
    ]);
    const b = JSON.parse(buildResources(p)[path]);
    expect(b.spawners.creature).toEqual([{ type: 'minecraft:cow', weight: 2, minCount: 1, maxCount: 2, extra: 1 }, { type: 'minecraft:fox', weight: 20, minCount: 2, maxCount: 3 }]);
    expect(b.spawners.monster).toEqual([{ type: 'minecraft:zombie', weight: 95, minCount: 4, maxCount: 4 }]);
    expect(b.spawners.ambient).toHaveLength(1);
    expect(b.spawners.custom_cat).toBe('x');
    expect(b.custom).toBe(true);
    expect(b.spawn_costs).toEqual({ 'minecraft:cow': { energy_budget: 0.1, charge: 0.5 }, 'minecraft:fox': { energy_budget: 0.12, charge: 0.7 } });
    expect((p.resources[path] as any).spawners.creature).toHaveLength(2); // projeto não mutado
    expect(Object.keys(buildResources(p)).some((k) => k.includes('biome_modifier'))).toBe(false);
  });

  it('biomas externos: add_spawns/add_spawn_costs/remove_spawns NeoForge com aviso global', () => {
    const p = withSpawnRules(proj(), [
      rule({ id: 'frog', entity: 'coolmod:glow_frog', biomes: ['minecraft:swamp', 'wf_m:glade'], weight: 5, minCount: 1, maxCount: 2, cost: { energyBudget: 0.2, charge: 1 } }),
      rule({ id: 'norabbit', mode: 'remove', entity: 'minecraft:rabbit', biomes: ['minecraft:desert'] }),
    ]);
    const res = buildResources(p);
    expect(JSON.parse(res['data/wf_m/neoforge/biome_modifier/spawn_frog.json'])).toEqual({ type: 'neoforge:add_spawns', biomes: ['minecraft:swamp'], spawners: { type: 'coolmod:glow_frog', weight: 5, minCount: 1, maxCount: 2 } });
    expect(JSON.parse(res['data/wf_m/neoforge/biome_modifier/spawn_cost_frog.json'])).toEqual({ type: 'neoforge:add_spawn_costs', biomes: ['minecraft:swamp'], entity_types: 'coolmod:glow_frog', spawn_cost: { energy_budget: 0.2, charge: 1 } });
    expect(JSON.parse(res['data/wf_m/neoforge/biome_modifier/spawn_norabbit.json'])).toEqual({ type: 'neoforge:remove_spawns', biomes: ['minecraft:desert'], entity_types: 'minecraft:rabbit' });
    expect(JSON.parse(res[path]).spawners.creature.at(-1).type).toBe('coolmod:glow_frog');
    const msgs = validateProject(p).map((i) => i.message).join('\n');
    expect(msgs).toContain('alcance GLOBAL em minecraft:swamp');
    expect(msgs).toContain('categoria NATURAL');
    expect(msgs).toContain('TODOS os biomas');
    expect(effectiveDependencies(p).some((d) => d.id === 'coolmod')).toBe(true);
    const ai = JSON.parse(aiContextExport(p)['manifest.json'] as string);
    expect(ai.ids.mobSpawns[0]).toMatchObject({ entity: 'coolmod:glow_frog', globalBiomes: ['minecraft:swamp'] });
    expect(deltaExport(proj(), p).operations.map((o) => o.op + ' ' + o.path)).toContain('add data/wf_m/neoforge/biome_modifier/spawn_norabbit.json');
  });

  it('validação, paleta, remoção direta, migração', () => {
    expect(validateProject(withSpawnRules(proj(), [rule({ minCount: 3, maxCount: 1, weight: 0, biomes: ['wf_m:glade'] })])).filter((i) => i.level === 'error').map((i) => i.path)).toEqual(['modules.mob_spawns.rules[0].weight', 'modules.mob_spawns.rules[0].maxCount']);
    let p = withSpawnRules(proj(), [rule({})]);
    p = setSpawnField(setSpawnField(p, 'spawn:r:entity', 'coolmod:yeti'), 'spawn:r:biome', 'wf_m:glade');
    expect((p.modules.mob_spawns as any).rules[0]).toMatchObject({ entity: 'coolmod:yeti', biomes: ['wf_m:glade'] });
    const q = removeBiomeSpawn(p, 'wf_m:glade', 'creature', 0);
    expect((q.resources[path] as any).spawners.creature.map((e: any) => e.type)).toEqual(['minecraft:cow']);
    expect((p.resources[path] as any).spawners.creature).toHaveLength(2);
    const raw = JSON.parse(serializeProject(p)); raw.modules.mob_spawns = { note: 1 };
    expect((parseProject(JSON.stringify(raw)).modules.mob_spawns as any)).toEqual({ note: 1, rules: [] });
  });
});
