import { describe, expect, it } from 'vitest';
import { addBiome, aiContextExport, analyzeWorldgen, buildResources, createDimension, createProject, deltaExport, importEntries, isImportedDimension, minecraftExport, normalizeImportPath, parseProject, projectBiomes, serializeProject, setPath, switchTerrainPreset, validateProject, type TerrainDimension } from '../src';

const enc = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const base = () => createProject({ id: 'demo', name: 'Demo', namespace: 'wf_demo' });

describe('0.4 terreno, biomas e importação', () => {
  it('presets novos exportam e sobrevivem a salvar/abrir; troca de preset mantém blocos', () => {
    const p = base();
    p.dimensions.push(createDimension('wf_demo:mtn', { stoneBlock: 'coolmod:marble' }, 'worldforge:mountains'));
    const q = parseProject(serializeProject(p));
    expect(validateProject(q).filter((i) => i.level === 'error')).toEqual([]);
    expect(Object.keys(buildResources(q))).toContain('data/wf_demo/worldgen/noise/mtn_terrain.json');
    const sw = switchTerrainPreset(q.dimensions[1] as TerrainDimension, 'worldforge:floating_islands');
    expect(sw.preset.params.stoneBlock).toBe('coolmod:marble');
    expect(sw.preset.params.seaLevel).toBe(-64);
  });

  it('biomas: criar, duplicar, editar preservando features/spawns e campos desconhecidos', () => {
    let p = addBiome(base(), 'wf_demo:mist');
    const src = { ...(p.resources['data/wf_demo/worldgen/biome/mist.json'] as object), features: [[], ['minecraft:trees_plains']], spawners: { creature: [{ type: 'minecraft:sheep', weight: 12, minCount: 4, maxCount: 4 }] }, x_custom: { keep: true } };
    p = addBiome(p, 'wf_demo:mist2', src);
    const path = 'data/wf_demo/worldgen/biome/mist2.json';
    p = { ...p, resources: { ...p.resources, [path]: setPath(setPath(p.resources[path], ['effects', 'grass_color'], 0x55aa33), ['temperature'], 1.2) } };
    const out = JSON.parse(buildResources(p)[path]);
    expect(out.features).toEqual([[], ['minecraft:trees_plains']]);
    expect(out.x_custom).toEqual({ keep: true });
    expect(out.effects.grass_color).toBe(0x55aa33);
    expect(projectBiomes(p).map((b) => b.id)).toEqual(['wf_demo:mist', 'wf_demo:mist2']);
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    expect(() => addBiome(p, 'wf_demo:mist')).toThrow();
  });

  it('pasta de código-fonte: caminhos normalizados e dimensão importada sem conversão', () => {
    expect(normalizeImportPath('mymod/src/main/resources/data/mymod/dimension/void.json')).toBe('data/mymod/dimension/void.json');
    expect(normalizeImportPath('pack\\data\\x\\worldgen\\biome\\a.json')).toBe('data/x/worldgen/biome/a.json');
    const dim = { type: 'mymod:void', generator: { type: 'minecraft:noise', settings: 'mymod:void', biome_source: { type: 'minecraft:fixed', biome: 'mymod:ash' } }, neoforge_extra: 1 };
    const ns = { sea_level: 0, noise_router: { final_density: 'mymod:shape' }, unknown_field: [1, 2] };
    const r = importEntries(base(), [
      { path: 'mymod/src/main/resources/data/mymod/dimension/void.json', bytes: enc(dim) },
      { path: 'mymod/src/main/resources/data/mymod/worldgen/noise_settings/void.json', bytes: enc(ns) },
      { path: 'mymod/src/main/resources/data/mymod/worldgen/density_function/shape.json', bytes: enc({ type: 'minecraft:constant', argument: 1 }) },
      { path: 'mymod/build.gradle', bytes: enc('x') },
    ], 'mymod', 'folder');
    expect(r.dimensions).toEqual(['mymod:void']);
    const d = r.project.dimensions.find((x) => x.id === 'mymod:void')!;
    expect(isImportedDimension(d)).toBe(true);
    const res = buildResources(r.project);
    expect(JSON.parse(res['data/mymod/dimension/void.json'])).toEqual(dim);
    expect(JSON.parse(res['data/mymod/worldgen/noise_settings/void.json'])).toEqual(ns);
    expect(Object.keys(res).filter((k) => k.includes('mymod'))).toHaveLength(3); // nada gerado para a importada
    const wg = analyzeWorldgen(r.project);
    expect(wg.find((w) => w.kind === 'density_function')!.editable).toContain('(grafo de density function)'); // 1.3: editável pelo grafo (antes: só preservada)
    expect(wg.find((w) => w.kind === 'dimension')!.editable).toContain('generator.biome_source.biome');
    expect(validateProject(r.project).filter((i) => i.level === 'error')).toEqual([]);
    expect(JSON.parse(String(aiContextExport(r.project)['manifest.json'])).ids.importedDimensions).toEqual(['mymod:void']);
  });

  it('JAR: worldgen vira editável, mas só é exportado se modificado (override); campos desconhecidos mantidos', () => {
    const biome = { temperature: 0.5, downfall: 0.5, has_precipitation: true, effects: { fog_color: 1, sky_color: 2, water_color: 3, water_fog_color: 4 }, spawners: {}, spawn_costs: {}, carvers: {}, features: [], modded_field: 'x' };
    const r = importEntries(base(), [
      { path: 'META-INF/neoforge.mods.toml', bytes: enc('[[mods]]\nmodId="coolmod"\nversion="1.2.0"\n') },
      { path: 'data/coolmod/worldgen/biome/glow.json', bytes: enc(biome) },
      { path: 'data/coolmod/recipe/x.json', bytes: enc({}) },
    ], 'coolmod.jar', 'jar');
    const path = 'data/coolmod/worldgen/biome/glow.json';
    expect(r.project.resources[path]).toBeTruthy();
    expect(r.project.resources['data/coolmod/recipe/x.json']).toBeUndefined();
    expect(buildResources(r.project)[path]).toBeUndefined();
    const edited = { ...r.project, resources: { ...r.project.resources, [path]: setPath(r.project.resources[path], ['temperature'], 0.9) } };
    expect(JSON.parse(buildResources(edited)[path]).modded_field).toBe('x');
    expect(Object.keys(minecraftExport(edited))).toContain(`datapack/${path}`);
    expect(deltaExport(r.project, edited).operations).toEqual([expect.objectContaining({ op: 'add', path })]);
  });
});

describe('0.4.1 camadas no projeto', () => {
  it('dependências, AI Context, Delta, troca de preset e projetos antigos', () => {
    const a = base();
    const old = parseProject(serializeProject(a).replace(/"layers": \[\],?\n\s*/g, ''));
    expect((old.dimensions[0] as TerrainDimension).preset.params.layers).toEqual([]);
    const b = structuredClone(a);
    const d = b.dimensions[0] as TerrainDimension;
    d.preset.params.layers = [{ id: 'layer-1', name: 'Mármore', block: 'coolmod:marble', enabled: true, mode: 'absolute', offset: 0, thickness: 1, fromY: 30, toY: 40 }];
    expect(validateProject(b).filter((i) => i.level === 'error')).toEqual([]);
    const ai = JSON.parse(String(aiContextExport(b)['manifest.json']));
    expect(ai.ids.blocksUsed).toContain('coolmod:marble');
    expect(ai.dependencies.map((x: { id: string }) => x.id)).toContain('coolmod');
    const delta = deltaExport(a, b);
    expect(delta.operations).toEqual([expect.objectContaining({ op: 'modify', path: 'data/wf_demo/worldgen/noise_settings/islands.json' })]);
    expect(switchTerrainPreset(d, 'worldforge:mountains').preset.params.layers).toHaveLength(1);
  });
});
