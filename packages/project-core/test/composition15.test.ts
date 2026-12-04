// 1.5 Modular Worldgen Library & Semantic Composition: contrato, compilação determinística, dependências,
// receitas (aninhadas/portáveis), edição incremental, dimensões importadas (Inverted Realm) e Creation Kit 2.0.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  applyCompositionOp, applyWorldgenPatch, buildResources, compileComposition, compositionDoc, compositionStore, createProject, discoverModules,
  evalExpr, exportRecipe, importLibrary, moduleSchema, normalizeComposition, parseProject, projectFromWorldgen, recipeFromComposition, registryFor,
  configuredModule, serializeProject, validateModuleDef, validateProject, verifyRoundTrip, type Project,
} from '../src';
import { creationKit } from '../src/creationKit';
import type { TerrainParams } from '@worldforge/worldgen';

const IR = join(__dirname, '../../../examples/inverted-realm/original/datapack');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const originals = Object.fromEntries(walk(IR).map((f) => [relative(IR, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')]));
const loadIR = (): Project => projectFromWorldgen(Object.entries(originals).map(([path, t]) => ({ path, bytes: new TextEncoder().encode(t) })), { id: 'inverted_realm', name: 'Inverted Realm', namespace: 'respectcraft', source: 'datapack' }).project;
const fresh = (ns = 'demo') => createProject({ id: ns, name: ns, namespace: ns });
const doc = (o: Record<string, unknown>) => ({ format: 'worldforge-composition', version: 1, ...o });
const set = (p: Project, value: unknown) => applyCompositionOp(p, { op: 'composition.set', value });
const P = (p: Project, id: string) => (p.dimensions.find((d) => d.id === id)!.preset as unknown as { params: TerrainParams }).params;
const errors = (p: Project) => validateProject(p).filter((i) => i.level === 'error');

const FANTASY = doc({
  dimension: 'realm', create: { preset: 'worldforge:continents' },
  terrain: [{ id: 'highlands', module: 'worldforge:fractured_highlands', amplitude: 65 }, { id: 'islands', module: 'worldforge:floating_islands', altitude: [170, 280], density: 0.35 }],
  underground: [{ id: 'caverns', module: 'worldforge:mega_caverns', size: 1.6 }, { id: 'crystals', module: 'worldforge:crystal_caverns' }],
  environment: [{ id: 'alien', module: 'worldforge:alien_forest', primary: true }, { id: 'waste', module: 'worldforge:desolate_wasteland' }, { id: 'sky', module: 'worldforge:floating_island_ecosystem', altitude: [170, 280] }],
  surface: [{ id: 'geology', module: 'worldforge:layered_geology' }],
  vegetation: [{ id: 'formations', module: 'worldforge:crystal_formations', biomes: ['@alien'] }],
  structures: [{ id: 'ruins', module: 'worldforge:rare_ruins', spacing: 96 }],
  population: [{ id: 'fauna', module: 'worldforge:biome_spawns', biomes: ['@waste'] }],
});

describe('1.5 — contrato de módulos', () => {
  it('biblioteca built-in válida, sem avisos, com todas as categorias e descoberta compacta paginada', () => {
    const reg = registryFor(fresh());
    expect(reg.warnings).toEqual([]);
    const all = reg.modules();
    expect(all.length).toBeGreaterThanOrEqual(50);
    expect(new Set(all.map((m) => m.category))).toEqual(new Set(['terrain', 'underground', 'environment', 'surface', 'vegetation', 'structures', 'population']));
    for (const m of all) { expect(m.ai.length).toBeLessThanOrEqual(120); expect(m.emit.length).toBeGreaterThan(0); }
    const page = discoverModules(reg, { category: 'underground', limit: 3 });
    expect(page.items).toHaveLength(3);
    expect(page.next).toBe(3);
    expect(discoverModules(reg, { capability: 'terrain.upper' }).items.map((i) => i.id)).toContain('worldforge:floating_islands');
    expect(moduleSchema(reg, 'worldforge:floating_islands', { paramsOnly: true }).params.density).toMatch(/^number 0.35 \[0..1\]/);
  });
  it('rejeita módulos inválidos e expressões perigosas', () => {
    expect(() => validateModuleDef({ format: 'worldforge-module', version: 1, id: 'x', category: 'terrain', emit: [{ to: 'component' }] })).toThrow(/id/);
    expect(() => validateModuleDef({ format: 'worldforge-module', version: 1, id: 'u:x', category: 'terrain', params: {}, emit: [{ to: 'shell' }] })).toThrow(/to/);
    expect(() => validateModuleDef(JSON.parse('{"format":"worldforge-module","version":1,"id":"u:x","category":"terrain","params":{},"emit":[{"to":"relief","value":{"__proto__":{}}}]}'))).toThrow(/proibida/);
    expect(evalExpr('clamp(a * 2, 0, 1) + b.1', { a: 0.4, b: [0, 3] })).toBe(3.8);
    expect(() => evalExpr('process.exit()', {})).toThrow();
    expect(() => evalExpr('constructor', {})).toThrow(/desconhecido/);
  });
});

describe('1.5 — composição e compilação', () => {
  it('Caso A: dimensão de fantasia completa compila em recursos nativos válidos, de forma determinística', () => {
    const a = set(fresh(), FANTASY), b = set(fresh(), FANTASY);
    expect(errors(a.project)).toEqual([]);
    const ra = buildResources(a.project), rb = buildResources(b.project);
    expect(ra).toEqual(rb);
    const pr = P(a.project, 'demo:realm');
    expect(pr.components.map((c) => c.id)).toEqual(['highlands_highland', 'highlands_ledges', 'islands_islands']);
    expect(pr.caveGenerators.map((c) => c.id)).toEqual(['caverns_chambers', 'crystals_chambers']);
    expect(pr.islandBiome).toBe('demo:alien_biome');
    for (const k of ['worldgen/biome/alien_biome', 'worldgen/biome/crystals_crystal_cave', 'worldgen/structure/ruins_structure', 'worldgen/structure_set/ruins_set', 'worldgen/placed_feature/veg_formations_columns']) expect(ra[`data/demo/${k}.json`]).toBeDefined();
    // vegetação vinculada à instância por referência (@alien) e injetada só no bioma dela
    expect(JSON.parse(ra['data/demo/worldgen/biome/alien_biome.json']).features.flat()).toContain('demo:veg_formations_columns');
    expect(JSON.parse(ra['data/demo/worldgen/biome/waste_biome.json']).features.flat()).not.toContain('demo:veg_formations_columns');
    expect(JSON.parse(ra['data/demo/worldgen/biome/waste_biome.json']).spawners.monster[0].type).toBe('minecraft:zombie');
    expect(a.diagnostics.some((x) => /pode tocar o relevo/.test(x.message))).toBe(true); // interação de terreno
  });
  it('diagnósticos concisos: parâmetro fora da faixa, desconhecido, dependência, slot exclusivo e alvo incompatível', () => {
    const run = (mods: unknown[]) => compileComposition(fresh(), normalizeComposition(doc({ dimension: 'demo:islands', modules: mods }), 'demo'));
    expect(run([{ module: 'worldforge:floating_islands', density: 3 }]).diagnostics[0]).toMatchObject({ level: 'error', path: 'modules/floating_islands/density', message: 'fora de 0..1' });
    expect(run([{ module: 'worldforge:floating_islands', dens: 1 }]).diagnostics[0].message).toMatch(/parâmetro desconhecido/);
    expect(run([{ module: 'worldforge:floating_islnds' }]).diagnostics[0].message).toMatch(/quis dizer worldforge:floating_islands/);
    expect(run([{ module: 'worldforge:archipelago' }, { module: 'worldforge:archipelago', id: 'b' }]).diagnostics.some((x) => /slot exclusivo/.test(x.message))).toBe(true);
    expect(run([{ module: 'worldforge:underground_lakes' }, { module: 'worldforge:localized_aquifers' }]).diagnostics.some((x) => /underground.aquifer/.test(x.message))).toBe(true);
    expect(run([{ module: 'worldforge:floating_islands', altitude: [400, 500] }]).diagnostics.some((x) => /fora da dimensão/.test(x.message))).toBe(true);
    const shared = compileComposition(fresh(), normalizeComposition(doc({ dimension: 'demo:islands', shared: { altitude: [150, 200] }, modules: [{ module: 'worldforge:floating_islands' }, { module: 'worldforge:hanging_vegetation' }] }), 'demo'));
    expect(shared.ok).toBe(true);
    const comps = P(shared.project, 'demo:islands').components;
    expect(comps.at(-1)).toMatchObject({ yMin: 150, yMax: 200 }); // parâmetro compartilhado
  });
  it('edição incremental: um parâmetro muda só os recursos dele; desativar/remover desfaz exatamente', () => {
    const base = set(fresh(), FANTASY).project, before = buildResources(base);
    const r = applyWorldgenPatch(base, { format: 'worldforge-patch', version: 1, ops: [{ op: 'module.set', id: 'islands', params: { density: 0.6 } }] });
    const after = buildResources(r.project);
    const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
    expect(changed).toEqual(['data/demo/worldgen/noise_settings/realm.json']);
    // desativar e reativar devolve os mesmos bytes; remover a composição restaura o projeto sem ela
    const off = applyCompositionOp(base, { op: 'module.enable', id: 'ruins', enabled: false }).project;
    expect(buildResources(off)['data/demo/worldgen/structure_set/ruins_set.json']).toBeUndefined();
    const on = applyCompositionOp(off, { op: 'module.enable', id: 'ruins', enabled: true }).project;
    expect(buildResources(on)).toEqual(before);
    const removed = applyCompositionOp(base, { op: 'composition.remove' }).project;
    const pr = P(removed, 'demo:realm') as unknown as Record<string, unknown[]>;
    expect([pr.components.length, pr.caveGenerators.length, pr.layers.length]).toEqual([0, 0, 0]);
    expect(Object.keys(removed.resources).filter((k) => k.includes('/biome/'))).toEqual([]);
    expect(compositionStore(removed).compositions).toEqual([]);
    // substituir um módulo e mover instâncias mantêm o resto
    const rep = applyCompositionOp(base, { op: 'module.replace', id: 'caverns', module: 'worldforge:organic_caverns' }).project;
    expect(P(rep, 'demo:realm').caveGenerators.map((c) => c.id)).toEqual(['caverns_cheese', 'caverns_spaghetti', 'crystals_chambers']);
  });
  it('edição manual posterior de recurso emitido é detectada (sem sobrescrever)', () => {
    const base = set(fresh(), FANTASY).project;
    const path = 'data/demo/worldgen/biome/alien_biome.json';
    const edited = { ...base, resources: { ...base.resources, [path]: { ...(base.resources[path] as object), downfall: 0.1 } } };
    expect(() => applyCompositionOp(edited, { op: 'module.set', id: 'alien', params: { trees: 9 } })).toThrow(/editado manualmente/);
    expect(applyCompositionOp(edited, { op: 'module.set', id: 'alien', params: { trees: 9 }, force: true }).project).toBeDefined();
  });
  it('equivalência visual/API/offline: mesmo documento → mesmos recursos (estado salvo → doc → recompilação)', () => {
    const viaOp = set(fresh(), FANTASY).project;
    const viaPatch = applyWorldgenPatch(fresh(), { format: 'worldforge-patch', version: 1, ops: [{ op: 'composition.set', value: FANTASY }] }).project;
    const roundTrip = compositionDoc(compositionStore(viaOp).compositions[0]);
    const viaDoc = set(fresh(), JSON.parse(JSON.stringify(roundTrip))).project; // documento portátil (offline)
    const reopened = parseProject(serializeProject(viaOp));
    expect(buildResources(viaPatch)).toEqual(buildResources(viaOp));
    expect(buildResources(viaDoc)).toEqual(buildResources(viaOp));
    expect(buildResources(reopened)).toEqual(buildResources(viaOp));
  });
});

describe('1.5 — receitas', () => {
  it('receita aninhada (fantasy_realm ⊃ sky_archipelago, crystal_underworld) com parâmetros, overrides, replace e disable', () => {
    const r = set(fresh(), doc({ dimension: 'realm', recipe: 'worldforge:fantasy_realm', params: { amplitude: 80 }, overrides: { sky_islands: { density: 0.5 } }, replace: { under_lakes: { module: 'worldforge:localized_aquifers' } }, disable: ['fauna'] }));
    expect(errors(r.project)).toEqual([]);
    const ids = r.result!.instances.map((i) => `${i.id}${i.enabled ? '' : '(off)'}`);
    expect(ids).toContain('sky_islands');
    expect(ids).toContain('fauna(off)');
    expect(r.result!.instances.find((i) => i.id === 'under_lakes')!.module).toBe('worldforge:localized_aquifers');
    const comps = P(r.project, 'demo:realm').components;
    expect(comps.find((c) => c.id === 'highlands_highland')!.amplitude).toBe(80);
    expect(comps.find((c) => c.id === 'sky_islands_islands')!.density).toBe(0);
    // instância interna editada pela operação incremental vira override da composição
    const s = applyCompositionOp(r.project, { op: 'module.set', id: 'sky_islands', params: { density: 0.2 } }).project;
    expect(compositionStore(s).compositions[0].overrides!.sky_islands).toEqual({ density: 0.2 });
  });
  it('detecta ciclos e profundidade', () => {
    const p = applyCompositionOp(fresh(), { op: 'library.save', recipes: [
      { format: 'worldforge-recipe', version: 1, id: 'demo:a', title: 'A', modules: [{ id: 'b', recipe: 'demo:b' }] },
      { format: 'worldforge-recipe', version: 1, id: 'demo:b', title: 'B', modules: [{ id: 'a', recipe: 'demo:a' }] },
    ] }).project;
    expect(() => set(p, doc({ dimension: 'islands', recipe: 'demo:a' }))).toThrow(/cíclica/);
  });
  it('Caso C: receita personalizada exportada e importada noutro namespace (remapeamento, dependências, overrides, edição independente)', () => {
    let src = fresh('alpha');
    const reg0 = registryFor(src);
    const mine = configuredModule(reg0, 'worldforge:floating_islands', 'alpha:high_isles', { altitude: [200, 300], density: 0.5 }, 'High isles');
    src = applyCompositionOp(src, { op: 'library.save', modules: [mine] }).project;
    src = set(src, doc({ dimension: 'sky', create: { preset: 'worldforge:flat' }, modules: [{ id: 'isles', module: 'alpha:high_isles' }, { id: 'veg', module: 'worldforge:ground_vegetation', flower: 'alpha:glow_flower' }] })).project;
    const recipe = recipeFromComposition(src, 'sky', { id: 'alpha:sky_pack', title: 'Sky pack' });
    src = applyCompositionOp(src, { op: 'library.save', recipes: [recipe] }).project;
    const bundle = JSON.parse(JSON.stringify(exportRecipe(registryFor(src), 'alpha:sky_pack', 'alpha')));
    expect(bundle.modules.map((m: { id: string }) => m.id)).toEqual(['alpha:high_isles']);
    const imp = importLibrary(fresh('beta'), bundle);
    expect(imp).toMatchObject({ recipes: ['beta:sky_pack'], modules: ['beta:high_isles'], remapped: 'alpha' });
    expect(JSON.stringify(compositionStore(imp.project))).not.toMatch(/alpha:/);
    const used = set(imp.project, doc({ dimension: 'isles', create: { preset: 'worldforge:flat' }, recipe: 'beta:sky_pack', overrides: { isles: { density: 0.8 } } }));
    expect(errors(used.project)).toEqual([]);
    const comp = P(used.project, 'beta:isles').components[0];
    expect(comp).toMatchObject({ yMin: 200, density: 0.18 });
    expect(JSON.stringify(used.project.modules.vegetation)).toContain('beta:glow_flower');
    // edição independente: mudar a cópia importada não toca a origem
    expect(JSON.stringify(compositionStore(src))).not.toMatch(/beta:/);
  });
});

describe('1.5 — dimensões importadas (Caso B: Inverted Realm, somente leitura)', () => {
  const MODS = doc({
    id: 'ir_plus', dimension: 'respectcraft:inverted_realm', modules: [
      { id: 'upper', module: 'worldforge:floating_islands', altitude: [200, 240], density: 0.3 },
      { id: 'caves', module: 'worldforge:organic_caverns', altitude: [8, 60] },
      { id: 'crystal', module: 'worldforge:crystal_ecosystem' },
      { id: 'flora', module: 'worldforge:ground_vegetation', biomes: ['respectcraft:twisted_wilds'], flower: 'minecraft:blue_orchid' },
      { id: 'ruin', module: 'worldforge:rare_ruins', biomes: ['respectcraft:twisted_wilds'], spacing: 64 },
    ],
  });
  it('anexa módulos com edições nativas cirúrgicas e preserva o resto byte a byte', () => {
    const p = loadIR();
    const r = set(p, MODS);
    expect(errors(r.project)).toEqual([]);
    const before = buildResources(p), after = buildResources(r.project);
    const changed = Object.keys(before).filter((k) => after[k] !== before[k]).sort();
    expect(changed).toEqual([
      'data/respectcraft/dimension/inverted_realm.json', // biome_source fixed → checkerboard (original primeiro)
      'data/respectcraft/worldgen/biome/twisted_wilds.json', // features/estrutura adicionadas ao bioma
      'data/respectcraft/worldgen/noise_settings/inverted_realm.json', // final_density + componentes
    ]);
    const ns = JSON.parse(after['data/respectcraft/worldgen/noise_settings/inverted_realm.json']);
    expect(JSON.stringify(ns.noise_router.final_density)).toContain('{"type":"minecraft:add","argument1":-0.08,"argument2":"minecraft:end/base_3d_noise"}'); // banda nativa intacta
    expect(ns.surface_rule).toEqual(JSON.parse(before['data/respectcraft/worldgen/noise_settings/inverted_realm.json']).surface_rule);
    expect(JSON.parse(after['data/respectcraft/dimension/inverted_realm.json']).generator.biome_source.biomes).toEqual(['respectcraft:twisted_wilds', 'respectcraft:crystal_biome']);
    expect(after['data/respectcraft/worldgen/placed_feature/twisted_trees.json']).toBe(originals['data/respectcraft/worldgen/placed_feature/twisted_trees.json']);
    expect(after['data/respectcraft/worldgen/biome/twisted_wilds.json']).toContain('respectcraft:twisted_trees'); // referências modded preservadas
    expect(r.project.nativeBaseline).toEqual(p.nativeBaseline);
    // remover a composição devolve os 17 arquivos originais byte a byte
    const back = applyCompositionOp(r.project, { op: 'composition.remove' }).project;
    expect(verifyRoundTrip(back, originals).every((x) => x.identicalBytes)).toBe(true);
  });
  it('recusa com clareza módulos só para terreno gerado (sem reconstruir a dimensão)', () => {
    expect(() => set(loadIR(), doc({ dimension: 'respectcraft:inverted_realm', modules: [{ module: 'worldforge:plateaus' }] }))).toThrow(/não se aplica a dimensão importada/);
  });
});

describe('1.5 — Creation Kit 2.0 e compatibilidade', () => {
  it('kit por tarefa traz só as categorias pedidas; kits antigos continuam iguais nos campos 1.x', () => {
    const p = fresh();
    const caves = JSON.parse(String(creationKit(p, null, { composition: { task: 'caves' } })['kit.json']));
    expect(Object.keys(caves.composition.schemas).every((id) => /caverns|tunnels|fissures|lakes|aquifers|layers|geology|materials|cliff|ceiling|deposits|erosion|surface/.test(id))).toBe(true);
    expect(caves.composition.schemas['worldforge:rare_ruins']).toBeUndefined();
    expect(caves.composition.index.length).toBeLessThan(25);
    const legacy = JSON.parse(String(creationKit(p, null, { composition: false })['kit.json']));
    expect(legacy.composition).toBeUndefined();
    expect(legacy.format).toBe('worldforge-creation-kit');
    expect(legacy.patch.ops['module.set']).toBeDefined();
  });
  it('projetos sem composição são idênticos aos da 1.4 (nenhum campo novo serializado)', () => {
    const p = fresh();
    expect(serializeProject(parseProject(serializeProject(p)))).toBe(serializeProject(p));
    expect(serializeProject(p)).not.toContain('composition');
  });
});
