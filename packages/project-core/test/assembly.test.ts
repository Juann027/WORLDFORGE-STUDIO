import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { EMPTY, analyzeConnections, applyConnectors, assemblyPreset, encodeStructureNbt, gunzipBytes, gzipStored, newConnector, previewAssembly, readJigsaws, readNbtTyped, writeNbtTyped } from '@worldforge/worldgen';
import { addBiome, aiContextExport, applyAssemblyPreset, autoAssemblePieces, buildResources, createProject, deltaExport, importEntries, minecraftExport, piecesOf, poolsOf, resolvePieces, validateProject, withStructures } from '../src';

const base = () => addBiome(createProject({ id: 'a', name: 'A', namespace: 'wf_a' }), 'wf_a:ash');

describe('Structure Assembly 0.8.1', () => {
  it('NBT tipado: round-trip byte a byte; inflate = zlib; gzip stored legível pelo zlib', () => {
    const raw = encodeStructureNbt({ size: [3, 2, 3], palette: [{ Name: 'minecraft:stone' }, { Name: 'minecraft:oak_stairs', Properties: { facing: 'east' } }], blocks: [{ pos: [0, 0, 0], state: 0 }, { pos: [2, 1, 2], state: 1 }] });
    expect(writeNbtTyped(readNbtTyped(raw).root)).toEqual(raw);
    const z = new Uint8Array(gzipSync(Buffer.from(raw.length > 0 ? new Uint8Array([...raw, ...raw, ...raw]) : raw), { level: 9 }));
    expect(gunzipBytes(z)).toEqual(new Uint8Array(gunzipSync(z)));
    const big = new Uint8Array(200000).map((_, i) => (i * 31) % 251);
    expect(new Uint8Array(gunzipSync(gzipStored(big)))).toEqual(big);
    expect(gunzipBytes(new Uint8Array(gzipSync(big)))).toEqual(big);
  });

  it('conectores: lê do NBT, edita gerando variante e preserva o resto', () => {
    const pr = assemblyPreset('village', 'wf_a', 'village');
    const raw = gunzipBytes(pr.templates['data/wf_a/structure/village/street.nbt']);
    const js = readJigsaws(raw);
    expect(js).toHaveLength(4);
    expect(js[0]).toMatchObject({ orientation: 'north_up', name: 'wf_a:village_street', pool: 'wf_a:village/streets', finalState: 'minecraft:dirt_path' });
    const edited = [js[0], newConnector([1, 0, 4], 'up_north', { name: 'wf_a:top', pool: 'village/houses', target: 'wf_a:village_door' })];
    const out = applyConnectors(raw, edited, 'wf_a');
    const back = readJigsaws(out);
    expect(back).toHaveLength(2);
    expect(back[1]).toMatchObject({ pos: [1, 0, 4], orientation: 'up_north', joint: 'rollable', pool: 'wf_a:village/houses' });
    expect(readNbtTyped(out).root.v.map(([k]) => k)).toEqual(readNbtTyped(raw).root.v.map(([k]) => k));
    expect(() => applyConnectors(raw, [newConnector([9, 0, 0])], 'wf_a')).toThrow(/fora/);
  });

  it('preset vila: válido, exporta pools/structure/NBTs, conexões compatíveis e preview com várias peças', () => {
    const r = applyAssemblyPreset(base(), 'village', ['wf_a:ash']);
    const p = r.project;
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const res = buildResources(p);
    const st = JSON.parse(res[`data/wf_a/worldgen/structure/${r.structureId}.json`]);
    expect(st).toMatchObject({ type: 'minecraft:jigsaw', start_pool: 'wf_a:village/start', size: 6, max_distance_from_center: 80 });
    const streets = JSON.parse(res['data/wf_a/worldgen/template_pool/village/streets.json']);
    expect(streets.fallback).toBe('wf_a:village/ends');
    expect(streets.elements[0]).toMatchObject({ weight: 4, element: { location: 'wf_a:village/street', projection: 'terrain_matching' } });
    const mc = minecraftExport(p, r.binaries);
    expect(Object.keys(mc).filter((k) => k.endsWith('.nbt'))).toHaveLength(6);
    const edges = analyzeConnections('wf_a', resolvePieces(p), poolsOf(p));
    expect(edges.filter((e) => e.status === 'incompatible' || e.status === 'missing_pool')).toEqual([]);
    const s = p.modules.structures!.structures.find((x) => x.id === r.structureId)!;
    const pv = previewAssembly('wf_a', resolvePieces(p), poolsOf(p), s.assembly!, 42);
    expect(pv.placed.length).toBeGreaterThan(3);
    expect(new Set(pv.placed.map((x) => x.piece)).size).toBeGreaterThan(2);
    for (let i = 0; i < pv.placed.length; i++) for (let j = i + 1; j < pv.placed.length; j++) { const a = pv.placed[i], b = pv.placed[j]; expect([0, 1, 2].every((k) => a.min[k] <= b.max[k] && a.max[k] >= b.min[k])).toBe(false); }
    expect(previewAssembly('wf_a', resolvePieces(p), poolsOf(p), s.assembly!, 42)).toEqual(pv);
  });

  it('conectores editados → variante determinística; original preservado; Delta e AI Context', () => {
    const r = applyAssemblyPreset(base(), 'dungeon', ['wf_a:ash']);
    const pcs = piecesOf(r.project);
    const cap = resolvePieces(r.project).find((x) => x.id === 'dungeon_cap')!;
    const p2 = withStructures(r.project, { pieces: pcs.map((x) => (x.id === 'dungeon_cap' ? { ...x, connectors: [{ ...cap.connectors[0], finalState: 'minecraft:chiseled_stone_bricks' }] } : x)) });
    expect(validateProject(p2).filter((i) => i.level === 'error')).toEqual([]);
    const mc = minecraftExport(p2, r.binaries);
    const v = mc['datapack/data/wf_a/structure/wf_variant/dungeon_cap.nbt'] as Uint8Array;
    expect(v).toBeInstanceOf(Uint8Array);
    expect(mc['datapack/data/wf_a/structure/dungeon/cap.nbt']).toBeUndefined(); // original não usado diretamente
    expect(readJigsaws(new Uint8Array(gunzipSync(v)))[0].finalState).toBe('minecraft:chiseled_stone_bricks');
    expect(minecraftExport(p2, r.binaries)['datapack/data/wf_a/structure/wf_variant/dungeon_cap.nbt']).toEqual(v);
    expect(JSON.parse(buildResources(p2)['data/wf_a/worldgen/template_pool/dungeon/caps.json']).elements[0].element.location).toBe('wf_a:wf_variant/dungeon_cap');
    const d = deltaExport(r.project, p2, r.binaries);
    expect(d.operations.map((o) => `${o.op} ${o.path}`)).toEqual(expect.arrayContaining(['add data/wf_a/structure/wf_variant/dungeon_cap.nbt', 'remove data/wf_a/structure/dungeon/cap.nbt']));
    const ai = JSON.parse(aiContextExport(p2, r.binaries)['manifest.json'] as string).ids;
    expect(JSON.stringify(ai)).toContain('wf_variant/dungeon_cap');
  });

  it('peças externas (ex. GPT Work) com conectores: auto-conexão cria peças e pools', () => {
    const pr = assemblyPreset('ruins', 'wf_a', 'gpt');
    const imp = importEntries(base(), Object.entries(pr.templates).map(([path, bytes]) => ({ path, bytes })), 'gpt.zip', 'zip');
    const r = autoAssemblePieces(imp.project);
    expect(r.pieces).toHaveLength(5);
    expect(r.pools.sort()).toEqual(['wf_a:gpt/scatter']);
    const scatter = poolsOf(r.project).find((x) => x.id === 'gpt/scatter')!;
    expect(scatter.elements.map((e) => e.piece).sort()).toEqual(piecesOf(r.project).map((x) => x.id).sort());
    expect(scatter.fallback).toBe(EMPTY);
  });
});
