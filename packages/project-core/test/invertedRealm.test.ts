// Caso de aceitação 1.3: Inverted Realm (RespectCraft 0.5.7), importado do datapack original verbatim.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { applyWorldgenPatch, buildResources, changeSet, parseProject, previewDatapackFiles, projectFromWorldgen, selectiveExport, serializeProject, validateProject, verifyRoundTrip, worldgenContext, resourceDiff, revertResource, type Project } from '../src';
import { densityComponents, densitySection, solidRuns, getAt, inspectSurfaceRule, SurfaceEvaluator } from '@worldforge/worldgen';

const ROOT = join(__dirname, '../../../examples/inverted-realm/original/datapack');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const originals = Object.fromEntries(walk(ROOT).map((f) => [relative(ROOT, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')]));
const load = (): Project => projectFromWorldgen(Object.entries(originals).map(([path, t]) => ({ path, bytes: new TextEncoder().encode(t) })), { id: 'inverted_realm', name: 'Inverted Realm', namespace: 'respectcraft', source: 'RespectCraft 0.5.7 datapack' }).project;
const NS = 'data/respectcraft/worldgen/noise_settings/inverted_realm.json';
const TREES = 'data/respectcraft/worldgen/placed_feature/twisted_trees.json';
const env = (p: Project) => ({ seed: '0', functions: (id: string) => p.resources[`data/${id.split(':')[0]}/worldgen/density_function/${id.split(':')[1]}.json`], noises: () => undefined });

describe('Inverted Realm — aceitação', () => {
  it('1–2: importa sem perdas e exporta byte a byte inalterado', () => {
    const p = load();
    expect(p.dimensions.map((d) => d.id)).toEqual(['respectcraft:inverted_realm']);
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const rt = verifyRoundTrip(p, originals);
    expect(rt.length).toBe(17);
    expect(rt.every((r) => r.ok && r.identicalBytes)).toBe(true);
    expect(changeSet(p).every((c) => c.status === 'native')).toBe(true);
    // sobrevive a salvar/abrir
    const q = parseProject(serializeProject(p));
    expect(verifyRoundTrip(q, originals).every((r) => r.identicalBytes)).toBe(true);
    const pack = previewDatapackFiles(q);
    expect(pack['data/respectcraft/dimension/inverted_realm.json']).toBe(originals['data/respectcraft/dimension/inverted_realm.json']);
  });

  it('preserva solo + faixa flutuante Y148–236, densidade 3D, teto, carvers, partículas/sons/música e spawns', () => {
    const p = load();
    const fd = getAt(p.resources[NS], ['noise_router', 'final_density']);
    const comps = densityComponents(fd);
    expect(comps.wrappers[0]).toBe('minecraft:squeeze');
    expect(comps.components.map((c) => c.kind)).toEqual(['ground', 'floating']);
    expect([comps.components[1].yMin, comps.components[1].yMax]).toEqual([148, 236]);
    // preview aproximado: há colunas com terreno inferior E ilha acima de 148
    let both = 0;
    for (let x = 0; x < 2048; x += 16) { const runs = solidRuns(fd, env(p), x, 40, 0, 256, 2); if (runs.some(([a]) => a < 120) && runs.some(([a, b]) => b >= 148 && a <= 236 && a > 130)) both++; }
    expect(both).toBeGreaterThan(0);
    const sec = densitySection(fd, env(p), { z: 0, x0: 0, cols: 32, step: 8, minY: 0, height: 256, yStep: 4 });
    expect(sec.solidByRow[2]).toBeGreaterThan(0.9); // Y8: solo
    const band = Math.max(...Array.from(sec.solidByRow).slice(160 / 4, 220 / 4)), above = Math.max(...Array.from(sec.solidByRow).slice(Math.ceil(240 / 4)));
    expect(above).toBeLessThan(0.1); // acima da faixa: só bolhas raras do ruído do solo (como no vanilla: -1 + 1.6·n)
    expect(band).toBeGreaterThanOrEqual(above);
    const tree = inspectSurfaceRule(getAt(p.resources[NS], ['surface_rule']));
    expect(tree.children.some((c) => c.label.includes('teto'))).toBe(true);
    const ev = new SurfaceEvaluator();
    expect(ev.run(getAt(p.resources[NS], ['surface_rule']), { y: 180, minY: 0, maxY: 256, floorDepth: 5, ceilingDepth: 0, waterHeight: -Infinity, surfaceY: 200 })).toBe('minecraft:purple_terracotta');
    const biome = JSON.parse(buildResources(p)['data/respectcraft/worldgen/biome/twisted_wilds.json']);
    expect(biome.carvers.air).toEqual(['minecraft:cave', 'minecraft:canyon']);
    expect(biome.effects.particle.options.type).toBe('minecraft:dust_color_transition');
    expect(biome.effects.music.sound).toBe('minecraft:music.end');
    expect(biome.spawners.ambient.map((s: { type: string }) => s.type)).toEqual(['respectcraft:agua_viva_filhote', 'respectcraft:agua_viva']);
  });

  it('3: modifica só a faixa flutuante; solo e demais recursos intactos', () => {
    const p = load();
    const comps = densityComponents(getAt(p.resources[NS], ['noise_router', 'final_density'])).components;
    const island = comps[1], ground = comps[0];
    const lower = island.params.find((x) => x.label === 'gradiente from_y' && x.value === 148)!;
    const r = applyWorldgenPatch(p, { format: 'worldforge-patch', version: 1, ops: [{ op: 'set', resource: '@noise_settings/respectcraft:inverted_realm', path: ['noise_router', 'final_density', ...lower.path], value: 140 }] });
    expect(r.touched).toEqual([NS]);
    const after = densityComponents(getAt(r.project.resources[NS], ['noise_router', 'final_density'])).components;
    expect(after[1].yMin).toBe(140);
    expect(JSON.stringify(getAt(r.project.resources[NS], ['noise_router', 'final_density', ...ground.path]))).toBe(JSON.stringify(getAt(p.resources[NS], ['noise_router', 'final_density', ...ground.path])));
    expect(JSON.stringify(getAt(r.project.resources[NS], ['surface_rule']))).toBe(JSON.stringify(getAt(p.resources[NS], ['surface_rule'])));
    const cs = changeSet(r.project).filter((c) => c.status !== 'native');
    expect(cs.map((c) => [c.path, c.status])).toEqual([[NS, 'modified']]);
    expect(resourceDiff(r.project, NS)!.changes).toHaveLength(1);
    expect(changeSet(revertResource(r.project, NS)).every((c) => c.status === 'native')).toBe(true);
  });

  it('4 + 6: vegetação +20% sem reconstruir o terreno; exporta só o aprovado (pacote delta)', () => {
    const p = load();
    const r = applyWorldgenPatch(p, { format: 'worldforge-patch', version: 1, description: 'Mais árvores retorcidas (+20%)', ops: [{ op: 'frequency', feature: 'respectcraft:twisted_trees', factor: 1.2 }] });
    expect(r.touched).toEqual([TREES]);
    expect((r.project.resources[TREES] as { placement: unknown[] }).placement[0]).toEqual({ type: 'minecraft:noise_threshold_count', noise_level: 0.0, below_noise: 1, above_noise: 7 });
    const built = buildResources(r.project);
    expect(built[NS]).toBe(originals[NS]); // terreno não foi regenerado
    const ex = selectiveExport(r.project, 'modified');
    expect(Object.keys(ex.files).filter((k) => k.startsWith('files/'))).toEqual([`files/${TREES}`]);
    const m = JSON.parse(ex.files['manifest.json'] as string);
    expect(m.kind).toBe('worldforge-delta');
    expect(m.operations).toEqual([expect.objectContaining({ op: 'modify', path: TREES })]);
    const patch = JSON.parse(selectiveExport(r.project, 'patch').files['respectcraft.patch.json'] as string);
    expect(applyWorldgenPatch(p, patch).project.resources[TREES]).toEqual(r.project.resources[TREES]);
    // base divergente = conflito
    expect(() => applyWorldgenPatch(r.project, patch)).toThrow(/Conflito/);
  });

  it('contexto compacto para IA: alvo + dependências do projeto, sem o resto', () => {
    const p = load();
    const ctx = worldgenContext(p, ['biome:respectcraft:twisted_wilds']);
    const paths = ctx.resources.map((r) => r.path);
    expect(paths).toContain(TREES);
    expect(paths).toContain('data/respectcraft/worldgen/configured_feature/twisted_trees.json');
    expect(paths).not.toContain(NS);
    expect(ctx.externalRefs).toContain('respectcraft:agua_viva');
  });

  it('adiciona componente gerado (faixa extra) à dimensão importada sem alterar os componentes nativos', () => {
    const p = load();
    const r = applyWorldgenPatch(p, { format: 'worldforge-patch', version: 1, ops: [{ op: 'component.add', dimension: 'respectcraft:inverted_realm', component: { kind: 'band', id: 'shelf', yMin: 120, yMax: 140 }, combine: 'union' }] });
    const comps = densityComponents(getAt(r.project.resources[NS], ['noise_router', 'final_density'])).components;
    expect(comps.length).toBe(3);
    expect(r.touched).toContain('data/respectcraft/worldgen/noise/inverted_realm_c_shelf.json');
    expect(validateProject(r.project).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('Inverted Realm — aplicação segura no consumidor', () => {
  it('pacote "modified" aplica só os aprovados num mod simulado, detecta conflito e faz rollback', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, readFileSync: rf } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { dirname } = await import('node:path');
    const { apply, planApply, readPackage, rollback } = await import('../src/node/apply');
    const consumer = mkdtempSync(join(tmpdir(), 'wf-consumer-'));
    for (const [k, v] of Object.entries(originals)) if (k.startsWith('data/')) { const f = join(consumer, 'src/main/resources', k); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, v); }
    const p = applyWorldgenPatch(load(), { format: 'worldforge-patch', version: 1, ops: [{ op: 'frequency', feature: 'respectcraft:twisted_trees', factor: 1.2 }] }).project;
    const pkgDir = mkdtempSync(join(tmpdir(), 'wf-pkg-'));
    for (const [k, v] of Object.entries(selectiveExport(p, 'modified').files)) { const f = join(pkgDir, k); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, v); }
    const pkg = readPackage(pkgDir);
    const plan = planApply(pkg, consumer);
    expect(plan.conflicts, JSON.stringify(plan.conflicts)).toEqual([]);
    expect(plan.ops.filter((o) => o.action !== 'skip').map((o) => [o.target, o.action])).toEqual([[`src/main/resources/${TREES}`, 'update']]);
    apply(pkg, consumer, { expectPlanSha256: plan.planSha256 });
    expect(JSON.parse(rf(join(consumer, 'src/main/resources', TREES), 'utf8')).placement[0].above_noise).toBe(7);
    expect(rf(join(consumer, 'src/main/resources', NS), 'utf8')).toBe(originals[NS]);
    rollback(consumer);
    expect(rf(join(consumer, 'src/main/resources', TREES), 'utf8')).toBe(originals[TREES]);
    // consumidor editado por fora → conflito, nada escrito
    writeFileSync(join(consumer, 'src/main/resources', TREES), '{}');
    expect(planApply(pkg, consumer).conflicts.length).toBe(1);
  });
});

describe('Inverted Realm — MCP', () => {
  it('contexto, componentes e patch cirúrgico via MCP (escrita opt-in + sha esperado)', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { createMcp } = await import('../../../apps/editor/server/mcp');
    const ws = mkdtempSync(join(tmpdir(), 'wfws-')), home = mkdtempSync(join(tmpdir(), 'wfh-'));
    process.env.WF_HOME = home; process.env.WF_WORKSPACE = ws; process.env.WF_MCP_WRITE = '1';
    mkdirSync(join(ws, 'projects', 'inverted_realm'), { recursive: true });
    writeFileSync(join(ws, 'projects', 'inverted_realm', 'worldforge.project.json'), serializeProject(load()));
    const mcp = createMcp('/nao-usado'); let id = 0;
    const call = async (name: string, args: Record<string, unknown>) => ((await mcp.handle({ id: ++id, method: 'tools/call', params: { name, arguments: args } })) as { result: { isError: boolean; structuredContent: any } }).result;
    const comps = (await call('get_terrain_components', { project: 'inverted_realm', dimension: 'respectcraft:inverted_realm' })).structuredContent;
    expect(comps.components.map((c: { kind: string }) => c.kind)).toEqual(['ground', 'floating']);
    const ctx = (await call('get_worldgen_context', { project: 'inverted_realm', targets: ['@placed_feature/respectcraft:twisted_trees'] })).structuredContent;
    const sha = ctx.resources.find((x: { role: string }) => x.role === 'target').sha256;
    const r = await call('apply_worldgen_patch', { project: 'inverted_realm', expectedSha256: ctx.projectSha256, patch: { format: 'worldforge-patch', version: 1, base: { '@placed_feature/respectcraft:twisted_trees': sha }, ops: [{ op: 'frequency', feature: 'respectcraft:twisted_trees', factor: 1.2 }] } });
    expect(r.isError, JSON.stringify(r)).toBe(false);
    expect(r.structuredContent.touched).toEqual([TREES]);
    const mod = (await call('list_native_resources', { project: 'inverted_realm', status: 'modified' })).structuredContent;
    expect((mod.items ?? mod).map((x: { path: string }) => x.path)).toEqual([TREES]);
    delete process.env.WF_MCP_WRITE;
  });
});
