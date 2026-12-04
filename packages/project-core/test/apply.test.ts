import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeStructureNbt, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, type TerrainParams } from '@worldforge/worldgen';
import { addBiome, aiContextExport, createDimension, createProject, deltaExport, importEntries, serializeProject, sha256, withStructures, type Project } from '../src';
import { apply, planApply, readPackage, recover, rollback, STATE_DIR } from '../src/node/apply';
import { writeFiles } from '../../../apps/editor/server/projectService';
import { createMcp } from '../../../apps/editor/server/mcp';
import { writeProjectChecked, writeUserConfig } from '../../../apps/editor/server/workspaceCore';

const fault = vi.hoisted(() => ({ match: '', count: 0 }));
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();
  return { ...original, renameSync: (from: string, to: string) => {
    if (fault.match && to.endsWith(fault.match) && fault.count-- > 0) throw new Error('injected I/O failure');
    return original.renameSync(from, to);
  } };
});

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const env = { ...process.env };
afterEach(() => { process.env = { ...env }; fault.match = ''; fault.count = 0; });
const nbt = new Uint8Array(gzipSync(encodeStructureNbt({ size: [1, 1, 1], palette: [{ Name: 'minecraft:gold_block' }], blocks: [{ pos: [0, 0, 0], state: 0 }] })));

function project(): { p: Project; bins: Record<string, Uint8Array> } {
  let p = addBiome(createProject({ id: 'demo', name: 'Demo', namespace: 'wf_demo' }), 'wf_demo:ash');
  p.dimensions = [createDimension('wf_demo:land', {}, 'worldforge:continents')];
  const r = importEntries(p, [{ path: 'data/wf_demo/structure/tower.nbt', bytes: nbt }], 'tower.nbt', 'file');
  p = withStructures(r.project, { structures: [{ id: 'tower', name: 'T', template: 'wf_demo:tower', ...structuredClone(STRUCTURE_DEFAULTS), biomes: ['wf_demo:ash'] }], sets: [{ id: 's', name: 'S', structures: [{ structure: 'tower', weight: 1 }], ...STRUCTURE_SET_DEFAULTS, salt: 1 }] });
  return { p: { ...p, assets: p.assets.map((a) => ({ ...a, stored: true })) }, bins: r.binaries };
}
const params = (p: Project) => (p.dimensions[0].preset as { params: TerrainParams }).params;
function consumer() {
  const c = tmp('wfc-');
  mkdirSync(join(c, 'src/main/resources/META-INF'), { recursive: true });
  writeFileSync(join(c, 'src/main/resources/META-INF/neoforge.mods.toml'), 'modId="consumer"\n');
  mkdirSync(join(c, 'src/main/java/x'), { recursive: true });
  writeFileSync(join(c, 'src/main/java/x/Mod.java'), 'class Mod {}');
  return c;
}
const pkgDir = (files: Record<string, string | Uint8Array>) => { const d = tmp('wfp-'); writeFiles(d, files); return d; };
const R = 'src/main/resources/';

describe('Deterministic Apply 0.9.2', () => {
  it('AI Context → mod: cria JSON + NBT, ledger, reaplicar = nada; Java intocado', () => {
    const { p, bins } = project(), c = consumer();
    const pkg = readPackage(pkgDir(aiContextExport(p, bins)));
    const plan = planApply(pkg, c);
    expect(plan.layout).toBe('mod');
    expect(plan.conflicts).toEqual([]);
    expect(plan.ops.find((o) => o.path.endsWith('tower.nbt'))).toMatchObject({ action: 'create', binary: true });
    const r = apply(pkg, c, { expectPlanSha256: plan.planSha256 });
    expect(sha256(new Uint8Array(readFileSync(join(c, R, 'data/wf_demo/structure/tower.nbt'))))).toBe(sha256(nbt));
    expect(existsSync(join(c, R, 'data/wf_demo/dimension/land.json'))).toBe(true);
    expect(readFileSync(join(c, 'src/main/java/x/Mod.java'), 'utf8')).toBe('class Mod {}');
    expect(existsSync(r.report) && existsSync(join(r.backup, 'backup.json'))).toBe(true);
    expect(planApply(pkg, c).summary).toMatchObject({ create: 0, update: 0, skip: plan.ops.length });
  });

  it('Delta: atualiza só o esperado; conflitos (editado, desconhecido, base) interrompem antes de escrever; rollback', () => {
    const { p, bins } = project(), c = consumer();
    apply(readPackage(pkgDir(aiContextExport(p, bins))), c);
    const next = structuredClone(p); next.meta.revision = 1; params(next).islandHeight = 80;
    const delta = readPackage(pkgDir(deltaExport(p, next, bins).files));
    const plan = planApply(delta, c);
    expect(plan.ops.filter((o) => o.action !== 'skip').map((o) => o.action)).toEqual(['update']);
    // destino editado fora do WorldForge → conflito, nenhum arquivo muda
    const ns = join(c, R, 'data/wf_demo/worldgen/noise_settings/land.json');
    const edited = readFileSync(ns, 'utf8').replace('"sea_level"', '"sea_level" ');
    writeFileSync(ns, edited);
    expect(() => apply(delta, c)).toThrow(/conflitos/);
    expect(readFileSync(ns, 'utf8')).toBe(edited);
    writeFileSync(ns, edited.replace('"sea_level" ', '"sea_level"'));
    // plano revisado diferente do atual → recusa
    expect(() => apply(delta, c, { expectPlanSha256: '0'.repeat(64) })).toThrow(/plano mudou/);
    const r = apply(delta, c, { expectPlanSha256: plan.planSha256 });
    expect(r.written).toBe(1);
    // rollback recusado se o arquivo mudou depois; aceito depois de restaurado
    const after = readFileSync(ns, 'utf8');
    writeFileSync(ns, after + ' ');
    expect(() => rollback(c)).toThrow(/interrompido/);
    writeFileSync(ns, after);
    expect(rollback(c)).toMatchObject({ restored: 1, removed: 0 });
    expect(readFileSync(ns, 'utf8')).toBe(edited.replace('"sea_level" ', '"sea_level"'));
    // delta de outra base → conflito de projeto
    const other = structuredClone(next); other.meta.revision = 2; params(other).islandHeight = 90;
    const r2 = apply(delta, c);
    expect(planApply(readPackage(pkgDir(deltaExport(p, other, bins).files)), c).conflicts.map((x) => x.path)).toContain('(projeto)');
    expect(rollback(c, r2.applyId).applyId).toBe(r2.applyId);
  });

  it('arquivo desconhecido, remoção sem autorização, dependência ausente, link e traversal', () => {
    const { p, bins } = project(), c = consumer();
    const ai = aiContextExport(p, bins);
    mkdirSync(join(c, R, 'data/wf_demo/dimension'), { recursive: true });
    writeFileSync(join(c, R, 'data/wf_demo/dimension/land.json'), '{"meu":"arquivo"}');
    expect(planApply(readPackage(pkgDir(ai)), c).conflicts[0].reason).toMatch(/desconhecido/);
    // remoção (estrutura removida no Delta)
    const c2 = consumer();
    apply(readPackage(pkgDir(ai)), c2);
    const noStruct = { ...structuredClone(p), modules: { ...p.modules, structures: { structures: [], sets: [] } } };
    const del = readPackage(pkgDir(deltaExport(p, noStruct, bins).files));
    const pl = planApply(del, c2);
    expect(pl.needsAuthorization.length).toBeGreaterThan(0);
    expect(() => apply(del, c2)).toThrow(/autorização/);
    const r = apply(del, c2, { allowRemove: true });
    expect(r.deleted).toBeGreaterThan(0);
    expect(rollback(c2).restored).toBe(r.deleted);
    // dependência de mod não declarada → conflito (ou aviso com --allow-missing-deps)
    const dep = { ...structuredClone(p), dependencies: [...p.dependencies, { id: 'coolmod', kind: 'mod' as const, versionRange: '*', required: true }] };
    const c3 = consumer();
    const dp = readPackage(pkgDir(aiContextExport(dep, bins)));
    expect(planApply(dp, c3).conflicts.map((x) => x.reason).join()).toMatch(/coolmod/);
    expect(planApply(dp, c3, { allowMissingDeps: true }).conflicts).toEqual([]);
    // link simbólico no caminho do consumidor
    const c4 = consumer(), outside = tmp('wfo-');
    symlinkSync(outside, join(c4, R, 'data'));
    expect(planApply(readPackage(pkgDir(ai)), c4).conflicts.length).toBeGreaterThan(0);
    // traversal/origem adulterada no pacote
    const bad = pkgDir({ ...ai, 'manifest.json': (ai['manifest.json'] as string).replace('data/wf_demo/dimension/land.json', '../../evil.json') });
    expect(() => readPackage(bad)).toThrow(/não permitido/);
    const tampered = pkgDir({ ...ai, 'files/data/wf_demo/dimension/land.json': '{}' });
    expect(() => readPackage(tampered)).toThrow(/diverge/);
    // concorrência: lock presente
    mkdirSync(join(c3, STATE_DIR), { recursive: true }); writeFileSync(join(c3, STATE_DIR, 'apply.lock'), '1');
    expect(() => apply(dp, c3, { allowMissingDeps: true })).toThrow(/em andamento/);
  });


  it('confirma adoção por hash mesmo se o conteúdo é idêntico e revalida a origem', () => {
    const { p, bins } = project(), c = consumer();
    const pkg = readPackage(pkgDir(aiContextExport(p, bins)));
    const op = pkg.ops[0], t = join(c, R, op.path);
    mkdirSync(join(t, '..'), { recursive: true });
    writeFileSync(t, readFileSync(join(pkg.dir, 'files', op.path)));
    expect(planApply(pkg, c).conflicts.find(x => x.path === op.path)?.adoptSha256).toBe(op.sha256);
    expect(planApply(pkg, c, { adopt: { [op.path]: '0'.repeat(64) } }).conflicts.length).toBeGreaterThan(0);
    const opt = { adopt: { [op.path]: op.sha256! } };
    expect(planApply(pkg, c, opt).conflicts).toEqual([]);
    const changed = pkg.ops[1];
    writeFileSync(join(pkg.dir, 'files', changed.path), '{}');
    expect(() => apply(pkg, c, opt)).toThrow(/hash divergente/);
    expect(existsSync(join(c, R, changed.path))).toBe(false);
  });

  it('falha de I/O durante apply restaura os arquivos e permite nova tentativa', () => {
    const { p, bins } = project(), c = consumer();
    const pkg = readPackage(pkgDir(aiContextExport(p, bins)));
    const targets = planApply(pkg, c).ops.map(o => o.target);
    fault.match = join(c, targets[1]); fault.count = 1;
    expect(() => apply(pkg, c)).toThrow('injected I/O failure');
    for (const t of targets) expect(existsSync(join(c, t))).toBe(false);
    expect(existsSync(join(c, STATE_DIR, 'journal.json'))).toBe(false);
    fault.match = '';
    expect(apply(pkg, c).written).toBe(targets.length);
  });

  it('recupera journal persistido com aplicação parcial, recusa edição externa e retoma', () => {
    const { p, bins } = project(), c = consumer();
    const pkg = readPackage(pkgDir(aiContextExport(p, bins)));
    const r = apply(pkg, c);
    const done = JSON.parse(readFileSync(join(r.backup, 'done.json'), 'utf8'));
    const { ledgerBefore } = JSON.parse(readFileSync(join(r.backup, 'backup.json'), 'utf8'));
    const ledgerAfter = JSON.parse(readFileSync(join(c, STATE_DIR, 'ledger.json'), 'utf8'));
    const journal = join(c, STATE_DIR, 'journal.json');
    writeFileSync(journal, JSON.stringify({ version: 1, mode: 'apply', applyId: r.applyId, changes: done, ledgerBefore, ledgerAfter }));
    const first = join(c, done[0].target), second = join(c, done[1].target);
    unlinkSync(first);
    const original = readFileSync(second);
    writeFileSync(second, 'edição externa');
    expect(() => recover(c)).toThrow(/edicao externa/);
    expect(readFileSync(second, 'utf8')).toBe('edição externa');
    expect(existsSync(journal)).toBe(true);
    writeFileSync(second, original);
    expect(recover(c)?.removed).toBe(done.length - 1);
    expect(existsSync(journal)).toBe(false);
    expect(recover(c)).toBeNull();
    expect(planApply(pkg, c).summary.create).toBe(done.length);
  });

  it('rollback falho deixa journal e recuperação termina a restauração', () => {
    const { p, bins } = project(), c = consumer();
    apply(readPackage(pkgDir(aiContextExport(p, bins))), c);
    const next = structuredClone(p); params(next).islandHeight = 83;
    const r = apply(readPackage(pkgDir(deltaExport(p, next, bins).files)), c);
    const target = r.plan.ops.find(o => o.action === 'update')!.target;
    fault.match = join(c, target); fault.count = 1;
    expect(() => rollback(c)).toThrow('injected I/O failure');
    expect(existsSync(join(c, STATE_DIR, 'journal.json'))).toBe(true);
    fault.match = '';
    expect(recover(c)).toMatchObject({ restored: 1, removed: 0 });
    expect(existsSync(join(c, STATE_DIR, 'journal.json'))).toBe(false);
  });

  it('gravação do projeto com sha esperado (concorrência)', () => {
    const d = tmp('wfw-');
    const a = writeProjectChecked(d, '{"a":1}', null);
    expect(() => writeProjectChecked(d, '{"a":2}', null)).toThrow(/alterado no disco/);
    expect(() => writeProjectChecked(d, '{"a":2}', '0'.repeat(64))).toThrow(/alterado no disco/);
    expect(writeProjectChecked(d, '{"a":3}', a)).toBe(sha256('{"a":3}'));
  });
});

describe('MCP 0.9.2', () => {
  async function setup() {
    const home = tmp('wfh-'), ws = tmp('wfws-');
    process.env.WF_HOME = home; process.env.WF_WORKSPACE = ws; delete process.env.WF_MCP_WRITE;
    const { p, bins } = project();
    const dir = join(ws, 'projects', 'demo');
    mkdirSync(join(dir, 'assets/data/wf_demo/structure'), { recursive: true });
    writeFileSync(join(dir, 'worldforge.project.json'), serializeProject(p));
    writeFileSync(join(dir, 'delta-base.json'), serializeProject(p));
    for (const [k, v] of Object.entries(bins)) writeFileSync(join(dir, 'assets', k), v);
    const mcp = createMcp('/nao-usado');
    let id = 0;
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await mcp.handle({ id: ++id, method: 'tools/call', params: { name, arguments: args } }) as { result: { isError: boolean; structuredContent: any; content: { text: string }[] } };
      return r.result;
    };
    return { ws, call, mcp };
  }

  it('leitura compacta, escrita opt-in com sha esperado, import confinado, plano/apply só em consumidor autorizado', async () => {
    const { ws, call, mcp } = await setup();
    expect(((await mcp.handle({ id: 0, method: 'initialize', params: {} })) as any).result.serverInfo.name).toBe('worldforge');
    const tools = ((await mcp.handle({ id: 1, method: 'tools/list' })) as any).result.tools.map((t: any) => t.name);
    expect(tools).toEqual(['list_projects', 'get_project_summary', 'get_module', 'validate_project', 'patch_project', 'import_structure', 'list_native_resources', 'get_worldgen_context', 'get_terrain_components', 'apply_worldgen_patch', 'export_modified', 'export_delta', 'plan_apply', 'apply_delta', 'list_catalogs', 'list_mods', 'search_content', 'get_content', 'get_mod_summary', 'catalog_status', 'refresh_catalog', 'validate_content_refs', 'create_worldgen', 'list_operations', 'propose_worldgen_patch', 'list_proposals', 'get_proposal', 'review_proposal', 'preview_approximate', 'request_native_preview', 'native_preview_status', 'list_worldgen_modules', 'get_worldgen_module', 'list_recipes', 'get_recipe', 'get_composition', 'validate_composition', 'preview_composition', 'inspect_composition_output', 'compose_worldgen', 'propose_composition', 'save_recipe', 'export_recipe', 'import_library', 'composition_ops']);
    const list = await call('list_projects');
    expect(list.structuredContent.items[0]).toMatchObject({ id: 'demo', revision: 0 });
    const sum = (await call('get_project_summary', { project: 'demo' })).structuredContent;
    expect(sum.assets[0]).toMatchObject({ path: 'data/wf_demo/structure/tower.nbt', stored: true });
    expect(JSON.stringify(sum).length).toBeLessThan(4000);
    const big = (await call('get_module', { project: 'demo', module: 'dimension:wf_demo:land' })).structuredContent;
    expect(big.truncated ?? false).toBe(false);
    expect((await call('get_module', { project: 'demo', module: 'structures', path: 'structures[0].id' })).content[0].text).toBe('"tower"');
    expect((await call('get_module', { project: 'demo', module: '../x' })).isError).toBe(true);
    expect((await call('get_project_summary', { project: '../etc' })).isError).toBe(true);
    // escrita sem opt-in
    const op = [{ op: 'set', path: '/meta/goal', value: 'mais ilhas' }];
    expect((await call('patch_project', { project: 'demo', expectedSha256: sum.sha256, operations: op })).content[0].text).toMatch(/escrita desativada/);
    process.env.WF_MCP_WRITE = '1';
    expect((await call('patch_project', { project: 'demo', expectedSha256: '0'.repeat(64), operations: op })).content[0].text).toMatch(/conflito/);
    expect((await call('patch_project', { project: 'demo', expectedSha256: sum.sha256, operations: [{ op: 'set', path: '/meta/id', value: 'x' }] })).content[0].text).toMatch(/protegido/);
    expect((await call('patch_project', { project: 'demo', expectedSha256: sum.sha256, operations: [{ op: 'set', path: '/dimensions/0/preset/params/islandScale', value: 1 }] })).content[0].text).toMatch(/erros de validação/);
    const pr = (await call('patch_project', { project: 'demo', expectedSha256: sum.sha256, operations: [...op, { op: 'set', path: '/dimensions/0/preset/params/islandHeight', value: 70 }] })).structuredContent;
    expect(pr.revision).toBe(1);
    // import confinado a <workspace>/imports
    mkdirSync(join(ws, 'imports'), { recursive: true }); writeFileSync(join(ws, 'imports', 'hut.nbt'), nbt);
    expect((await call('import_structure', { project: 'demo', expectedSha256: pr.sha256, file: '../projects/demo/assets/data/wf_demo/structure/tower.nbt' })).isError).toBe(true);
    const imp = await call('import_structure', { project: 'demo', expectedSha256: pr.sha256, file: 'hut.nbt' });
    expect(imp.content[0].text).not.toMatch(/H4sI/); // nada de base64/bytes
    expect(existsSync(join(ws, 'projects/demo/assets/data/wf_demo/structure/hut.nbt'))).toBe(true);
    const ex = (await call('export_delta', { project: 'demo' })).structuredContent;
    expect(ex.operations.map((o: any) => o.path)).toContain('data/wf_demo/worldgen/noise_settings/land.json');
    // apply só em consumidor autorizado
    const c = consumer();
    expect((await call('plan_apply', { project: 'demo', kind: 'ai', consumer: 'meu-mod' })).content[0].text).toMatch(/não autorizado/);
    writeUserConfig({ consumers: [{ name: 'meu-mod', path: c }] });
    const plan = (await call('plan_apply', { project: 'demo', kind: 'ai', consumer: 'meu-mod' })).structuredContent;
    expect(plan.conflicts).toEqual([]);
    const done = (await call('apply_delta', { project: 'demo', kind: 'ai', consumer: 'meu-mod', planSha256: plan.planSha256 })).structuredContent;
    expect(done.written).toBe(plan.summary.create);
    expect(existsSync(join(c, R, 'data/wf_demo/structure/tower.nbt'))).toBe(true);
    expect(existsSync(join(c, R, 'data/wf_demo/structure/hut.nbt'))).toBe(false); // importado mas sem estrutura que o use: não exportado
  });
});
