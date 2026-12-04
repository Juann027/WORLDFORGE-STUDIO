import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { assemblyPreset, newCaveGenerator, newReliefModifier } from '@worldforge/worldgen';
import { createProject, sha256 } from '@worldforge/project-core';
import { creationKit } from '../packages/project-core/src/creationKit';

const folder = 'examples/portable';
const write = (file: string, v: unknown) => writeFileSync(join(folder, file), JSON.stringify(v, null, 2) + '\n');
const blueprint = (definitions: unknown[]) => ({
  format: 'worldforge-blueprint',
  version: 1,
  target: { minecraft: '1.21.1', loader: 'neoforge' },
  definitions,
});
const biome = {
  kind: 'biome',
  id: 'mist_grove',
  values: { temperature: 0.55, downfall: 0.85, effects: { sky_color: 9096368 } },
};
write('biome.json', blueprint([biome]));
write(
  'dimension.json',
  blueprint([
    {
      kind: 'dimension',
      id: 'highlands',
      preset: 'worldforge:continents',
      values: {
        islandBiome: '@biome/mist_grove',
        islandScale: 1024,
        dimensionType: { fixed_time: 15000, ambient_light: 0.12 },
        surfaceBlock: 'minecraft:moss_block',
        relief: [newReliefModifier('ridges', [])],
        layers: [
          {
            id: 'basalt',
            name: 'Basalt',
            block: 'minecraft:basalt[axis=y]',
            enabled: true,
            mode: 'absolute',
            offset: 0,
            thickness: 1,
            fromY: -48,
            toY: -16,
          },
        ],
        climate: { enabled: true, humidity: { scale: 512 } },
        extraBiomes: [{ biome: 'minecraft:meadow', zone: 'land', temperature: 0.5, humidity: 0.2 }],
        caveGenerators: [newCaveGenerator('tunnel', [], -48, 48)],
        aquifer: { enabled: true },
        undergroundBiomes: [{ biome: 'minecraft:lush_caves', minDepth: 32, temperature: 0.2, humidity: 0.8 }],
      },
    },
    biome,
    {
      kind: 'ore',
      id: 'copper',
      values: {
        biomes: ['@biome/mist_grove'],
        targets: [{ target: '#minecraft:stone_ore_replaceables', state: 'minecraft:copper_ore' }],
      },
    },
    { kind: 'vegetation', id: 'trees', preset: 'tree', values: { count: 2, biomes: ['@biome/mist_grove'] } },
    { kind: 'spawn', id: 'foxes', values: { entity: 'minecraft:fox', biomes: ['@biome/mist_grove'] } },
  ]),
);
const a = assemblyPreset('ruins', 'demo', 'observatory');
const assembly = blueprint([
  ...a.pieces.map(({ id, ...values }) => ({ kind: 'piece', id, values })),
  ...a.pools.map(({ id, elements, ...values }) => ({
    kind: 'pool',
    id,
    values: { ...values, elements: elements.map((e) => ({ ...e, piece: '@piece/' + e.piece })) },
  })),
  {
    kind: 'structure',
    id: 'observatory',
    values: {
      ...a.placement,
      biomes: ['minecraft:plains'],
      assembly: { ...a.assembly, startPool: '@pool/' + a.startPool },
    },
  },
  {
    kind: 'structure_set',
    id: 'landmarks',
    values: { structures: [{ structure: '@structure/observatory', weight: 1 }] },
  },
]);
write('assembly.json', assembly);
const manifest = {
  format: 'worldforge-assets',
  version: 1,
  assets: Object.entries(a.templates).map(([path, bytes]) => ({
    path,
    size: bytes.length,
    sha256: sha256(bytes),
  })),
};
const zip = new JSZip();
const options = { date: new Date('2020-01-01T00:00:00Z'), createFolders: false };
zip
  .file('blueprint.json', JSON.stringify(assembly), options)
  .file('manifest.json', JSON.stringify(manifest), options);
for (const [p, b] of Object.entries(a.templates)) zip.file(p, b, options);
writeFileSync(
  join(folder, 'assembly.zip'),
  await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
);
const p = createProject({ id: 'demo', name: 'Demo', namespace: 'demo' });
const kit = creationKit(
  p,
  {
    source: 'illustrative offline subset',
    unavailable: ['other registries'],
    entries: [
      {
        kind: 'block',
        id: 'minecraft:basalt',
        mod: 'minecraft',
        properties: { axis: ['x', 'y', 'z'] },
        defaults: { axis: 'y' },
      },
      { kind: 'biome', id: 'minecraft:plains', mod: 'minecraft' },
      { kind: 'entity', id: 'minecraft:fox', mod: 'minecraft', category: 'creature' },
    ],
  },
  { context: true },
);
mkdirSync(join(folder, 'creation-kit'), { recursive: true });
for (const [name, data] of Object.entries(kit)) writeFileSync(join(folder, 'creation-kit', name), data);
