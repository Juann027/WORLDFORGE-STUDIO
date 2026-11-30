import { gzipSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, encodeStructureNbt, spreadCandidate, summarizeStructureNbt, type StructureDef } from '@worldforge/worldgen';
import { addBiome, aiContextExport, buildResources, createProject, datapackHash, deltaExport, importEntries, minecraftExport, moddedRefs, previewDatapackFiles, previewWorldKey, setStructureField, sha256, validateProject, withStructures } from '../src';

const nbt = (block = 'minecraft:gold_block') => new Uint8Array(gzipSync(encodeStructureNbt({ size: [3, 2, 3], palette: [{ Name: block }, { Name: 'minecraft:oak_stairs', Properties: { facing: 'east' } }], blocks: [{ pos: [0, 0, 0], state: 0 }, { pos: [1, 0, 0], state: 0 }, { pos: [2, 1, 2], state: 1 }] })));
const def = (o: Partial<StructureDef> = {}): StructureDef => ({ id: 'tower', name: 'Torre', template: 'wf_s:tower', ...structuredClone(STRUCTURE_DEFAULTS), biomes: ['wf_s:ash'], ...o });

function setup(bytes = nbt()) {
  let p = addBiome(createProject({ id: 's', name: 'S', namespace: 'wf_s' }), 'wf_s:ash');
  const r = importEntries(p, [{ path: 'data/wf_s/structure/tower.nbt', bytes }], 'tower.nbt', 'file');
  p = withStructures(r.project, { structures: [def()], sets: [{ id: 'towers', name: 'Torres', structures: [{ structure: 'tower', weight: 3 }], ...STRUCTURE_SET_DEFAULTS, salt: 1234 }] });
  return { p, binaries: r.binaries };
}

describe('estruturas 0.6.1', () => {
  it('importa NBT do usuário intacto e exporta byte a byte (Minecraft, AI Context, Preview)', () => {
    const bytes = nbt();
    const { p, binaries } = setup(bytes);
    const a = p.assets.find((x) => x.path === 'data/wf_s/structure/tower.nbt')!;
    expect(a).toMatchObject({ kind: 'nbt', stored: true, sha256: sha256(bytes), size: bytes.length });
    expect(binaries[a.path]).toBe(bytes);
    const mc = minecraftExport(p, binaries);
    expect(mc['datapack/data/wf_s/structure/tower.nbt']).toEqual(bytes);
    expect(JSON.parse(mc['manifest.json'] as string).files).toContainEqual({ path: 'datapack/data/wf_s/structure/tower.nbt', sha256: sha256(bytes) });
    const ai = aiContextExport(p, binaries);
    expect(ai['files/data/wf_s/structure/tower.nbt']).toEqual(bytes);
    expect(JSON.parse(ai['manifest.json'] as string).operations).toContainEqual({ op: 'write', path: 'data/wf_s/structure/tower.nbt', sha256: sha256(bytes), bytes: bytes.length, binary: true });
    expect(Object.values(ai).every((v) => typeof v !== 'string' || !v.includes('H4sI'))).toBe(true); // nunca base64 em texto
    const prev = previewDatapackFiles(p, binaries);
    expect(prev['data/wf_s/structure/tower.nbt']).toEqual(bytes);
    // Sem bytes (ou bytes adulterados) o NBT fica fora: nada é exportado com hash divergente.
    expect(minecraftExport(p)['datapack/data/wf_s/structure/tower.nbt']).toBeUndefined();
    expect(minecraftExport(p, { [a.path]: nbt('minecraft:dirt') })['datapack/data/wf_s/structure/tower.nbt']).toBeUndefined();
    // Chave do mundo de preview muda com o binário e é = sha256(seed, caminho\0bytes\0…).
    expect(previewWorldKey(p, p.dimensions[0].id, binaries)).not.toBe(previewWorldKey(p, p.dimensions[0].id));
    expect(previewWorldKey(p, p.dimensions[0].id, binaries)).toBe(`wf_s-${datapackHash(prev, BigInt(p.dimensions[0].preset.type === 'worldforge:imported' ? '0' : String(p.dimensions[0].preset.params.seed)).toString()).slice(0, 8)}`);
  });

  it('resumo do NBT: dimensões e materiais', () => {
    const s = summarizeStructureNbt(new Uint8Array(gunzipSync(nbt())));
    expect(s).toEqual({ size: [3, 2, 3], dataVersion: 3955, blocks: { 'minecraft:gold_block': 2, 'minecraft:oak_stairs': 1 }, palette: 2, entities: 0, jigsaws: [] });
  });

  it('recursos nativos: template_pool de peça única, jigsaw, structure_set random_spread', () => {
    const { p } = setup();
    const res = buildResources(withStructures(p, { sets: [{ id: 'towers', name: 'Torres', structures: [{ structure: 'tower', weight: 3 }, { structure: 'minecraft:igloo', weight: 1 }], ...STRUCTURE_SET_DEFAULTS, salt: 1234, frequency: 0.5 }] }));
    expect(JSON.parse(res['data/wf_s/worldgen/template_pool/tower.json'])).toEqual({ fallback: 'minecraft:empty', elements: [{ weight: 1, element: { element_type: 'minecraft:single_pool_element', location: 'wf_s:tower', processors: 'minecraft:empty', projection: 'rigid' } }] });
    expect(JSON.parse(res['data/wf_s/worldgen/structure/tower.json'])).toMatchObject({ type: 'minecraft:jigsaw', biomes: ['wf_s:ash'], start_pool: 'wf_s:tower', size: 1, start_height: { absolute: 0 }, project_start_to_heightmap: 'WORLD_SURFACE_WG', terrain_adaptation: 'beard_thin', step: 'surface_structures' });
    expect(JSON.parse(res['data/wf_s/worldgen/structure_set/towers.json'])).toEqual({ structures: [{ structure: 'wf_s:tower', weight: 3 }, { structure: 'minecraft:igloo', weight: 1 }], placement: { type: 'minecraft:random_spread', spacing: 24, separation: 8, salt: 1234, frequency: 0.5, frequency_reduction_method: 'default', spread_type: 'linear' } });
    // structure existente no conjunto = alcance global avisado; nada escrito fora do namespace do projeto.
    const q = withStructures(p, { sets: [{ id: 'towers', name: 'Torres', structures: [{ structure: 'minecraft:igloo', weight: 1 }], ...STRUCTURE_SET_DEFAULTS }] });
    expect(validateProject(q).some((i) => i.message.includes('alcance GLOBAL'))).toBe(true);
    expect(Object.keys(buildResources(q)).filter((k) => k.includes('/worldgen/structure')).every((k) => k.startsWith('data/wf_s/'))).toBe(true);
    expect(validateProject(p).filter((i) => i.path.startsWith('modules.structures'))).toEqual([]);
  });

  it('reuso, templates externos, NBT de JAR não redistribuído, paleta', () => {
    let { p } = setup();
    p = withStructures(p, { structures: [def({ id: 'ext', template: 'coolmod:ruins/a', biomes: ['minecraft:plains'] }), def({ id: 'vil', reuse: 'coolmod:village' })], sets: [{ id: 'mix', name: 'Mix', structures: [{ structure: 'ext', weight: 1 }, { structure: 'vil', weight: 2 }], ...STRUCTURE_SET_DEFAULTS }] });
    const res = buildResources(p);
    expect(res['data/wf_s/worldgen/structure/vil.json']).toBeUndefined();
    expect(JSON.parse(res['data/wf_s/worldgen/structure_set/mix.json']).structures).toEqual([{ structure: 'wf_s:ext', weight: 1 }, { structure: 'coolmod:village', weight: 2 }]);
    expect(moddedRefs(p).map((r) => `${r.kind}:${r.id}`)).toEqual(['structure_template:coolmod:ruins/a', 'structure:coolmod:village']);
    const jar = importEntries(p, [{ path: 'data/coolmod/structure/ruins/a.nbt', bytes: nbt() }, { path: 'META-INF/neoforge.mods.toml', bytes: new TextEncoder().encode('[[mods]]\nmodId="coolmod"\nversion="1.0"') }], 'coolmod.jar', 'jar');
    expect(jar.binaries['data/coolmod/structure/ruins/a.nbt']).toBeUndefined();
    expect(Object.keys(minecraftExport(jar.project, { 'data/coolmod/structure/ruins/a.nbt': nbt() })).some((k) => k.endsWith('.nbt'))).toBe(false);
    const q = setStructureField(setStructureField(p, 'structure:ext:biome', 'coolmod:dunes'), 'set:mix:add', 'minecraft:igloo');
    expect(q.modules.structures!.structures[0].biomes).toEqual(['minecraft:plains', 'coolmod:dunes']);
    expect(q.modules.structures!.sets[0].structures.at(-1)).toEqual({ structure: 'minecraft:igloo', weight: 1 });
    // pasta antiga "structures/" é normalizada para "structure/" (1.21)
    expect(importEntries(p, [{ path: 'data/wf_s/structures/old.nbt', bytes: nbt() }], 'x.zip', 'zip').binaries['data/wf_s/structure/old.nbt']).toBeDefined();
  });

  it('delta: NBT novo/modificado como arquivo binário com hashes', () => {
    const { p, binaries } = setup();
    const empty = withStructures(p, { structures: [], sets: [] });
    const add = deltaExport(empty, p, binaries);
    expect(add.operations).toContainEqual({ op: 'add', path: 'data/wf_s/structure/tower.nbt', sha256: sha256(binaries['data/wf_s/structure/tower.nbt']) });
    expect(add.files['files/data/wf_s/structure/tower.nbt']).toEqual(binaries['data/wf_s/structure/tower.nbt']);
    const v2 = nbt('minecraft:diamond_block');
    const p2 = importEntries(p, [{ path: 'data/wf_s/structure/tower.nbt', bytes: v2 }], 'tower.nbt', 'file').project;
    const mod = deltaExport(p, p2, { 'data/wf_s/structure/tower.nbt': v2 });
    expect(mod.operations).toEqual([{ op: 'modify', path: 'data/wf_s/structure/tower.nbt', baseSha256: sha256(binaries['data/wf_s/structure/tower.nbt']), sha256: sha256(v2) }]);
    expect(deltaExport(p, p, binaries).operations).toEqual([]);
  });

  it('random_spread: candidatos determinísticos dentro da região', () => {
    const t = { spacing: 24, separation: 8, salt: 1234, frequency: 1, spreadType: 'linear' as const };
    for (const [i, j] of [[0, 0], [-1, 3], [5, -7]]) {
      const c = spreadCandidate(1337n, t, i, j);
      expect(c.x - i * 24).toBeGreaterThanOrEqual(0); expect(c.x - i * 24).toBeLessThan(16);
      expect(c.z - j * 24).toBeGreaterThanOrEqual(0); expect(c.z - j * 24).toBeLessThan(16);
      expect(spreadCandidate(1337n, t, i, j)).toEqual(c);
    }
  });
});
