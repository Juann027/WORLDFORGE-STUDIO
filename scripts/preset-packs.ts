// Gera um datapack com todos os presets de terreno (+ bioma do projeto, clima, transição, cavernas e camada profunda)
// para validação nos codecs reais: cd bridge && ./gradlew test --tests '*WorldgenPresetsTest*'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addBiome, createDimension, createProject, minecraftExport, setPath, validateProject } from '../packages/project-core/src/index';
import { TERRAIN_PRESET_TYPES } from '../packages/worldgen/src/index';

const out = process.argv[2] ?? 'bridge/build/wf-packs/all';
let p = createProject({ id: 'presets', name: 'Presets 0.4', namespace: 'wf_presets' });
p.dimensions = TERRAIN_PRESET_TYPES.map((t) => createDimension(`wf_presets:${t.split(':')[1]}`, {}, t));
p = addBiome(p, 'wf_presets:mist');
const mist = 'data/wf_presets/worldgen/biome/mist.json';
p.resources[mist] = setPath(setPath(p.resources[mist], ['effects', 'grass_color'], 0x55aa33), ['effects', 'foliage_color'], 0x338822);
const c = p.dimensions.find((d) => d.id === 'wf_presets:continents')!;
if (c.preset.type !== 'worldforge:imported') Object.assign(c.preset.params, {
  caves: true, transitionBiome: 'minecraft:beach',
  extraBiomes: [{ biome: 'wf_presets:mist', zone: 'land', temperature: -0.6, humidity: 0.7 }, { biome: 'minecraft:desert', zone: 'land', temperature: 0.8, humidity: -0.7 }, { biome: 'minecraft:frozen_ocean', zone: 'ocean', temperature: -0.8, humidity: 0 }],
});
// 0.4.1 — camadas: estrato absoluto + camada relativa (ilhas); topo relativo com cavernas + estrato profundo (continentes).
const L = (id: string, block: string, mode: 'surface' | 'absolute', a: number, b: number) => ({ id, name: id, block, enabled: true, mode, offset: mode === 'surface' ? a : 0, thickness: mode === 'surface' ? b : 1, fromY: mode === 'absolute' ? a : 0, toY: mode === 'absolute' ? b : 0 });
const oi = p.dimensions.find((d) => d.id === 'wf_presets:ocean_islands')!;
if (oi.preset.type !== 'worldforge:imported') oi.preset.params.layers = [L('strata', 'minecraft:terracotta', 'absolute', 20, 30), L('clay', 'minecraft:clay', 'surface', 4, 3), { ...L('off', 'minecraft:diamond_block', 'absolute', -60, 200), enabled: false }];
if (c.preset.type !== 'worldforge:imported') c.preset.params.layers = [
  // 0.4.2: bioma (AND) + mistura por ruído com fallback; estrato condicionado a ruído.
  { ...L('dune', 'minecraft:sand', 'surface', 0, 1), conditions: [{ id: 'c1', type: 'biome' as const, biomes: ['minecraft:desert'] }], mix: { scale: 16, materials: [{ block: 'minecraft:red_sand', min: 0, max: 5 }] } },
  L('moss', 'minecraft:moss_block', 'surface', 0, 1),
  { ...L('tuff', 'minecraft:tuff', 'absolute', -20, -10), conditions: [{ id: 'c1', type: 'noise' as const, scale: 32, min: 0, max: 5 }] },
];
const mt = p.dimensions.find((d) => d.id === 'wf_presets:mountains')!;
if (mt.preset.type !== 'worldforge:imported') Object.assign(mt.preset.params, { islandScale: 96, islandHeight: 160 }), mt.preset.params.layers = [{ ...L('cliff', 'minecraft:andesite', 'surface', 0, 2), conditions: [{ id: 'c1', type: 'steep' as const }] }];
const f = p.dimensions.find((d) => d.id === 'wf_presets:floating_islands')!;
if (f.preset.type !== 'worldforge:imported') f.preset.params.caves = true;
// 0.5 — minérios: bioma do projeto (injeção direta), bioma externo (biome modifier global) e reuso de feature vanilla.
p.modules.ores = { ores: [
  { id: 'wfgold', name: 'WF Gold', enabled: true, targets: [{ target: '#minecraft:stone_ore_replaceables', state: 'minecraft:raw_gold_block' }, { target: '#minecraft:deepslate_ore_replaceables', state: 'minecraft:raw_iron_block' }],
    minY: -40, maxY: 40, distribution: 'triangle', size: 9, count: 40, rarity: 1, discardOnAir: 0, biomes: ['wf_presets:mist'] },
  { id: 'wfglobal', name: 'WF Global', enabled: true, targets: [{ target: 'minecraft:stone', state: 'minecraft:raw_copper_block' }], minY: 0, maxY: 60, distribution: 'uniform', size: 6, count: 4, rarity: 2, discardOnAir: 0.5, biomes: ['minecraft:desert'] },
  { id: 'dia', name: 'Diamante', enabled: true, reuse: 'minecraft:ore_diamond', targets: [], minY: 0, maxY: 0, distribution: 'uniform', size: 0, count: 0, rarity: 1, discardOnAir: 0, biomes: ['wf_presets:mist'] },
] };
const errors = validateProject(p).filter((i) => i.level === 'error');
if (errors.length) { console.error(errors); process.exit(1); }
rmSync(out, { recursive: true, force: true });
for (const [k, v] of Object.entries(minecraftExport(p))) {
  if (!k.startsWith('datapack/')) continue;
  const dest = join(out, k.slice('datapack/'.length));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, v);
}
console.log(`datapack: ${out} (${p.dimensions.length} dimensões)`);
