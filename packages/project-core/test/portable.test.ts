import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { encodeStructureNbt, gzipStored } from '@worldforge/worldgen';
import { createProject, minecraftExport, sha256 } from '../src';
import { readData, reviewBlueprint } from '../src/blueprint';
import { creationKit } from '../src/creationKit';
import { readExchange } from '../src/portablePackage';
import { historyReducer } from '../../../apps/editor/src/state/history';
const base = () => createProject({ id: 'demo', name: 'Demo', namespace: 'demo' });
const file = (name: string) => readFileSync(new URL('../../../examples/portable/' + name, import.meta.url));
const input = (definitions: unknown[]) => ({
  text: JSON.stringify({ format: 'worldforge-blueprint', version: 1, definitions }),
  assets: [],
});
const review = (defs: unknown[]) => reviewBlueprint(base(), input(defs));
const dimension = { kind: 'dimension', id: 'islands', values: { seaLevel: 66 } };
const successful = (r: ReturnType<typeof review>) =>
  expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);

describe('Portable AI Exchange v1', () => {
  it('exports only selected modules and dimension IDs, without private project metadata', () => {
    const p = base();
    p.meta.goal = '/private/workspace';
    p.meta.sessionToken = 'do-not-export';
    const kit = creationKit(p, null, { context: true, modules: ['dimension'], dimensions: ['demo:other'] });
    const data = JSON.parse(String(kit['kit.json']));
    expect(data.context.dimension).toEqual([]);
    expect(Object.keys(data.modules)).toEqual(['dimension']);
    expect(data.modules.dimension.values.properties.islandThreshold.maximum).toBe(1);
    expect(JSON.stringify(kit)).not.toMatch(/private\/workspace|do-not-export/);
  });
  it('resolves forward references without MCP and shares the ordinary editor project and Minecraft exporter', async () => {
    const p = base(),
      original = structuredClone(p);
    const r = reviewBlueprint(p, await readExchange(file('dimension.json'), false));
    successful(r);
    expect(p).toEqual(original);
    let h = historyReducer(
      { present: { project: p, label: 'base', at: 0 }, past: [], future: [] },
      { type: 'apply', label: 'Import', update: () => r.project },
    );
    expect(historyReducer(h, { type: 'undo' }).present.project).toEqual(p);
    h = historyReducer(h, {
      type: 'apply',
      label: 'Set temperature',
      update: (q) => ({
        ...q,
        resources: {
          ...q.resources,
          'data/demo/worldgen/biome/mist_grove.json': {
            ...(q.resources['data/demo/worldgen/biome/mist_grove.json'] as object),
            temperature: 0.71,
          },
        },
      }),
    });
    const out = minecraftExport(h.present.project);
    expect(JSON.parse(String(out['datapack/data/demo/worldgen/biome/mist_grove.json'])).temperature).toBe(0.71);
    expect(String(out['datapack/data/demo/dimension/highlands.json'])).toContain('demo:mist_grove');
  });
  it('requires a per-ID decision and applies edit or remove only on a reviewed copy', () => {
    const p = base(),
      data = input([dimension]),
      key = 'dimension/demo:islands';
    expect(reviewBlueprint(p, data).conflicts).toEqual([key]);
    expect(reviewBlueprint(p, data, {}, { [key]: 'keep' }).changes).toEqual([]);
    const replaced = reviewBlueprint(p, data, {}, { [key]: 'replace' });
    successful(replaced);
    expect(replaced.edits[key].some((c) => c.path === 'seaLevel' && c.after === 66)).toBe(true);
    const r = review([{ ...dimension, op: 'edit' }]);
    successful(r);
    const removed = review([{ kind: 'dimension', id: 'islands', op: 'remove' }]);
    expect(removed.project.dimensions).toHaveLength(0);
    expect(p.dimensions).toHaveLength(1);
  });
  it.each(
    [
      [{ kind: 'biome', id: 'a', values: { meta: { namespace: 'bad' } } }],
      [{ kind: 'dimension', id: 'x', values: { islandBiome: '@biome/missing' } }],
      [{ kind: 'dimension', id: 'x', values: { islandBiome: '@dimension/x' } }],
      [
        { kind: 'biome', id: 'a' },
        { kind: 'biome', id: 'a' },
      ],
      [{ kind: 'biome', id: '../escape' }],
      [{ kind: 'calamidade', id: 'x' }],
      [{ kind: 'biome', id: 'x', op: 'apply' }],
      [{ kind: 'dimension', id: 'x', values: { caveGenerators: [{ shape: 'cheese' }] } }],
    ].map((definitions) => [definitions]),
  )('rejects unauthorized or ambiguous operations %#', (definitions) => {
    expect(() => review(definitions)).toThrow();
  });
  it('rejects duplicate members, forbidden keys, version mismatch and invalid properties', () => {
    for (const s of ['{"id":1,"id":2}', '{"values":[{"__proto__":{}}]}', '{"constructor":{}}'])
      expect(() => readData(s)).toThrow();
    expect(() =>
      reviewBlueprint(base(), {
        text: JSON.stringify({ format: 'worldforge-blueprint', version: 2 }),
        assets: [],
      }),
    ).toThrow(/version/);
    expect(() => review([{ kind: 'biome', id: 'x', values: { temperature: 8 } }])).toThrow(/temperature/);
  });
  it('round-trips external NBT bytes through Assembly and exports its reachable pools and sets', async () => {
    const input = await readExchange(file('assembly.zip'), true),
      r = reviewBlueprint(base(), input);
    successful(r);
    const out = minecraftExport(r.project, r.binaries);
    expect(input.assets.length).toBe(5);
    for (const a of input.assets) expect(sha256(out['datapack/' + a.path])).toBe(sha256(a.bytes));
    expect(Object.keys(out)).toContain('datapack/data/demo/worldgen/template_pool/observatory/start.json');
    expect(Object.keys(out)).toContain('datapack/data/demo/worldgen/structure_set/landmarks.json');
    const missing = reviewBlueprint(base(), { ...input, assets: [] });
    expect(missing.issues.some((i) => i.level === 'error' && i.message.includes('NBT'))).toBe(true);
  });
  it.each(['traversal', 'hash', 'missing', 'script', 'format', 'size', 'unlisted', 'active-nbt'])(
    'rejects invalid package %s',
    async (mode) => {
      const zip = await JSZip.loadAsync(file('assembly.zip'));
      const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
      const a = manifest.assets[0];
      if (mode === 'traversal') zip.file('../escape', 'bad', { createFolders: false });
      if (mode === 'hash') a.sha256 = '0'.repeat(64);
      if (mode === 'missing') zip.remove(a.path);
      if (mode === 'script') zip.file('run.js', 'void 0');
      if (mode === 'active-nbt') {
        const b=gzipStored(encodeStructureNbt({size:[1,1,1],palette:[{Name:'minecraft:command_block'}],blocks:[{pos:[0,0,0],state:0}]}));
        zip.file(a.path,b);a.size=b.length;a.sha256=sha256(b);
      }
      if (mode === 'size') a.size++;
      if (mode === 'unlisted') manifest.assets.pop();
      if (mode === 'format') {
        zip.file(a.path, 'broken');
        a.size = 6;
        a.sha256 = sha256('broken');
      }
      zip.file('manifest.json', JSON.stringify(manifest));
      await expect(readExchange(await zip.generateAsync({ type: 'uint8array' }), true)).rejects.toThrow();
    },
  );
});
