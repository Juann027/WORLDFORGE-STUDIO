// 1.4: operações semânticas, propostas (humano no controle), API unificada (MCP = HTTP = CLI) e tamanho de contexto.
import { describe, expect, it, beforeEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { applyWorldgenPatch, changeSet, projectFromWorldgen, selectiveExport, serializeProject, verifyRoundTrip, worldgenContext, type Project } from '../src';
import { densityComponents, getAt } from '@worldforge/worldgen';
import { createMcp } from '../../../apps/editor/server/mcp';

const ROOT = join(__dirname, '../../../examples/inverted-realm/original/datapack');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const originals = Object.fromEntries(walk(ROOT).map((f) => [relative(ROOT, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')]));
const load = (): Project => projectFromWorldgen(Object.entries(originals).map(([path, t]) => ({ path, bytes: new TextEncoder().encode(t) })), { id: 'inverted_realm', name: 'Inverted Realm', namespace: 'respectcraft', source: 'RespectCraft datapack' }).project;
const NS = 'data/respectcraft/worldgen/noise_settings/inverted_realm.json';
const BIOME = 'data/respectcraft/worldgen/biome/twisted_wilds.json';
const patch = (ops: unknown[]) => ({ format: 'worldforge-patch', version: 1, ops });

describe('1.4 operações semânticas (Inverted Realm)', () => {
  it('component.shift: abaixa a faixa de ilhas 15 blocos; solo e o resto byte a byte', () => {
    const p = load();
    const r = applyWorldgenPatch(p, patch([{ op: 'component.shift', dimension: 'respectcraft:inverted_realm', dy: -15 }]));
    expect(r.touched).toEqual([NS]);
    const comps = densityComponents(getAt(r.project.resources[NS], ['noise_router', 'final_density'])).components;
    expect(comps.map((c) => [c.kind, c.yMin, c.yMax])).toEqual([['ground', 0, 132], ['floating', 133, 221]]);
    expect(r.changes).toHaveLength(4); // from_y/to_y dos dois gradientes da máscara
    const rt = verifyRoundTrip(r.project, originals);
    expect(rt.filter((x) => !x.identicalBytes).map((x) => x.path)).toEqual([NS]);
  });

  it('spawn.scale reduz só o peso pedido; biome.create e structure.add criam o mínimo', () => {
    const p = load();
    const r = applyWorldgenPatch(p, patch([
      { op: 'spawn.scale', biome: 'respectcraft:twisted_wilds', entity: 'respectcraft:agua_viva_filhote', factor: 0.5 },
      { op: 'biome.create', id: 'respectcraft:crystal_wilds', from: 'respectcraft:twisted_wilds', features: { vegetal_decoration: ['respectcraft:patch_crystal_sprouts', 'respectcraft:amethyst_rock'] } },
      { op: 'structure.add', id: 'respectcraft:rare_dungeon', pool: 'minecraft:trial_chambers/chamber/end', biomes: '#minecraft:is_overworld', spacing: 64, separation: 24 },
    ]));
    const biome = r.project.resources[BIOME] as { spawners: { ambient: { weight: number }[] } };
    expect(biome.spawners.ambient.map((s) => s.weight)).toEqual([6, 1]);
    expect(r.touched).toEqual([BIOME, 'data/respectcraft/worldgen/biome/crystal_wilds.json', 'data/respectcraft/worldgen/structure/rare_dungeon.json', 'data/respectcraft/worldgen/structure_set/rare_dungeon.json'].sort());
    expect((r.project.resources['data/respectcraft/worldgen/structure_set/rare_dungeon.json'] as { placement: { spacing: number } }).placement.spacing).toBe(64);
    expect(r.warnings.some((w) => w.includes('crystal_wilds'))).toBe(true);
    expect(() => applyWorldgenPatch(p, patch([{ op: 'spawn.scale', biome: 'respectcraft:twisted_wilds', entity: 'minecraft:zombie', factor: 2 }]))).toThrow(/não está nos spawners/);
    // selective export: só o que mudou
    const ex = selectiveExport(r.project, 'modified');
    expect(ex.changes.filter((c) => c.status !== 'native').map((c) => c.path).sort()).toEqual([...r.touched].sort());
  });
});

describe('1.4 API unificada e propostas', () => {
  let ws: string;
  beforeEach(() => {
    const home = mkdtempSync(join(tmpdir(), 'wf14-home-')); ws = mkdtempSync(join(tmpdir(), 'wf14-ws-'));
    process.env.WF_HOME = home; process.env.WF_WORKSPACE = ws; delete process.env.WF_MCP_WRITE;
    mkdirSync(join(ws, 'projects', 'ir'), { recursive: true });
    writeFileSync(join(ws, 'projects', 'ir', 'worldforge.project.json'), serializeProject(load()));
  });

  it('proposta → revisão humana; agente sem opt-in não aprova; mesma ferramenta via MCP e call()', async () => {
    const mcp = createMcp('/nao-usado');
    const ops = await mcp.call('list_operations', {}) as { tools: string[]; semantic: string[] };
    expect(ops.semantic).toContain('component.shift');
    expect(JSON.stringify(ops).length).toBeLessThan(2500); // descoberta compacta
    const prop = await mcp.call('propose_worldgen_patch', { project: 'ir', patch: patch([{ op: 'frequency', feature: 'respectcraft:twisted_trees', factor: 1.2 }]) }) as { proposal: string; touched: string[] };
    expect(prop.touched).toEqual(['data/respectcraft/worldgen/placed_feature/twisted_trees.json']);
    const before = readFileSync(join(ws, 'projects', 'ir', 'worldforge.project.json'), 'utf8');
    await expect(mcp.call('review_proposal', { project: 'ir', proposal: prop.proposal, decision: 'approve' })).rejects.toThrow(/escrita desativada/);
    expect(readFileSync(join(ws, 'projects', 'ir', 'worldforge.project.json'), 'utf8')).toBe(before); // projeto intocado
    // o mesmo via JSON-RPC (MCP)
    const rpc = await mcp.handle({ id: 1, method: 'tools/call', params: { name: 'list_proposals', arguments: { project: 'ir' } } }) as { result: { structuredContent: { items: { id: string; status: string }[] } } };
    expect(rpc.result.structuredContent.items.map((x) => x.status)).toEqual(['pending']);
    // decisão do usuário (editor: human) aplica e salva com revisão+1
    const ok = await mcp.call('review_proposal', { project: 'ir', proposal: prop.proposal, decision: 'approve' }, { human: true }) as { revision: number; touched: string[] };
    expect(ok.touched).toHaveLength(1);
    const saved = JSON.parse(readFileSync(join(ws, 'projects', 'ir', 'worldforge.project.json'), 'utf8')) as Project;
    expect(changeSet(saved).filter((c) => c.status !== 'native').map((c) => c.path)).toEqual(['data/respectcraft/worldgen/placed_feature/twisted_trees.json']);
    const preview = await mcp.call('preview_approximate', { project: 'ir', dimension: 'respectcraft:inverted_realm', width: 128, yStep: 16 }) as { source: string; components: unknown[] };
    expect(preview.source).toBe('approximate');
    expect(preview.components).toHaveLength(2);
  });

  it('proposta que criaria conflito de base é recusada antes de gravar', async () => {
    const mcp = createMcp('/nao-usado');
    await expect(mcp.call('propose_worldgen_patch', { project: 'ir', patch: { ...patch([{ op: 'set', resource: '@biome/respectcraft:twisted_wilds', path: '/temperature', value: 0.5 }]), base: { '@biome/respectcraft:twisted_wilds': '0'.repeat(64) } } })).rejects.toThrow(/Conflito/);
  });

  it('contexto compacto: só o recurso afetado, bem menor que o projeto inteiro', () => {
    const p = load();
    const full = serializeProject(p).length;
    const ctx = JSON.stringify(worldgenContext(p, ['@placed_feature/respectcraft:twisted_trees'], { depth: 0 }));
    expect(ctx.length).toBeLessThan(full / 4);
    expect(JSON.parse(ctx).resources.map((r: { path: string }) => r.path)).toEqual(['data/respectcraft/worldgen/placed_feature/twisted_trees.json']);
  });
});
