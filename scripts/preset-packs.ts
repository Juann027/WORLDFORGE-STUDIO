// Gera um datapack com todos os presets de terreno (+ bioma do projeto, clima, transição, cavernas e camada profunda)
// para validação nos codecs reais: cd bridge && ./gradlew test --tests '*WorldgenPresetsTest*'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { SPAWN_DEFAULTS, addBiome, applyDimensionTypePreset, setDimensionTypeField, applyUndergroundPreset, vegetationOf, applyAssemblyPreset, piecesOf, resolvePieces, createDimension, createProject, datapackHash, importEntries, minecraftExport, previewDatapackFiles, setPath, sha256, validateProject, withStructures } from '../packages/project-core/src/index';
import { STRUCTURE_DEFAULTS, TERRAIN_PRESET_TYPES, DIMENSION_TYPE_PRESETS, buildDimensionType, validateDimensionTypeJson, caveDensity, newReliefModifier, encodeStructureNbt, newVegetation, spreadCandidate } from '../packages/worldgen/src/index';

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
// 0.6.1 — estrutura: NBT importado (torre 3×4×3 de ouro + degrau) → jigsaw de peça única no bioma mist; set com frequência < 1.
const tower = new Uint8Array(gzipSync(encodeStructureNbt({ size: [3, 4, 3], palette: [{ Name: 'minecraft:gold_block' }, { Name: 'minecraft:oak_stairs', Properties: { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false' } }],
  blocks: [...[0, 1, 2].flatMap((x) => [0, 1, 2].map((z) => ({ pos: [x, 0, z] as [number, number, number], state: 0 }))), ...[1, 2, 3].map((y) => ({ pos: [1, y, 1] as [number, number, number], state: 0 })), { pos: [0, 1, 0], state: 1 }] })));
const imp = importEntries(p, [{ path: 'data/wf_presets/structure/tower.nbt', bytes: tower }], 'tower.nbt', 'file');
const spread = { spacing: 6, separation: 2, salt: 4242, frequency: 0.75, spreadType: 'linear' as const };
p = withStructures(imp.project, {
  structures: [{ id: 'tower', name: 'Torre', template: 'wf_presets:tower', ...structuredClone(STRUCTURE_DEFAULTS), biomes: ['wf_presets:mist'] }],
  sets: [{ id: 'towers', name: 'Torres', enabled: true, structures: [{ structure: 'tower', weight: 1 }], ...spread }],
});
// 0.8.1 — Structure Assembly: preset de vila (6 peças com conectores) no bioma mist; fim de rua com conector editado → variante.
const asm = applyAssemblyPreset(p, 'village', ['wf_presets:mist']);
const endC = resolvePieces(asm.project).find((x) => x.id === 'village_street_end')!.connectors;
p = withStructures(asm.project, { pieces: piecesOf(asm.project).map((x) => (x.id === 'village_street_end' ? { ...x, connectors: [{ ...endC[0], finalState: 'minecraft:mossy_cobblestone' }] } : x)) });
const bins = { ...imp.binaries, ...asm.binaries };
// 0.6.2 — vegetação no bioma mist: árvore (tronco/copa distintos), grupo de flores, cogumelo gigante, reuso; capim marinho global.
const vTree = newVegetation('tree', 'wftree', 'WF Árvore');
vTree.tree = { ...vTree.tree!, trunk: 'minecraft:birch_log', foliage: 'minecraft:azalea_leaves', baseHeight: 5, heightRandA: 2 };
const vMush = newVegetation('mushroom', 'wfshroom', 'WF Cogumelo');
vMush.mushroom = { form: 'huge_red', cap: 'minecraft:red_mushroom_block[down=false]', stem: 'minecraft:mushroom_stem[up=false,down=false]', radius: 2 };
p.modules.vegetation = { items: [
  { ...vTree, count: 4, biomes: ['wf_presets:mist'] },
  { ...newVegetation('plant', 'wfflowers', 'WF Flores'), rarity: 1, patch: { materials: [{ state: 'minecraft:cornflower', weight: 1 }, { state: 'minecraft:lily_of_the_valley', weight: 1 }], tries: 48, xzSpread: 6, ySpread: 2 }, biomes: ['wf_presets:mist'] },
  { ...vMush, count: 1, rarity: 1, biomes: ['wf_presets:mist'] },
  { ...newVegetation('reuse', 'wfreuse', 'Reuso'), reuse: 'minecraft:flower_default', biomes: ['wf_presets:mist'] },
  { ...newVegetation('aquatic', 'wfsea', 'WF Capim'), biomes: ['minecraft:frozen_ocean'] },
] };
// 0.7 — spawns: bioma mist (projeto) com spawns prévios + custo; regras locais (add/substitui/remove) e externas (deserto).
p.resources[mist] = setPath(setPath(p.resources[mist], ['spawners'], { creature: [{ type: 'minecraft:sheep', weight: 12, minCount: 4, maxCount: 4 }, { type: 'minecraft:cow', weight: 8, minCount: 4, maxCount: 4 }], ambient: [{ type: 'minecraft:bat', weight: 10, minCount: 8, maxCount: 8 }] }), ['spawn_costs'], { 'minecraft:bat': { energy_budget: 0.5, charge: 0.1 } });
const R = (o: Record<string, unknown>) => ({ ...structuredClone(SPAWN_DEFAULTS), name: String(o.id), ...o }) as any;
p.modules.mob_spawns = { rules: [
  R({ id: 'fox', entity: 'minecraft:fox', biomes: ['wf_presets:mist'], weight: 20, minCount: 2, maxCount: 3, cost: { energyBudget: 0.12, charge: 0.7 } }),
  R({ id: 'cow', entity: 'minecraft:cow', biomes: ['wf_presets:mist'], weight: 3, minCount: 1, maxCount: 2 }),
  R({ id: 'zombie', entity: 'minecraft:zombie', category: 'monster', biomes: ['wf_presets:mist'], weight: 95, minCount: 4, maxCount: 4 }),
  R({ id: 'nosheep', mode: 'remove', entity: 'minecraft:sheep', biomes: ['wf_presets:mist'] }),
  R({ id: 'frog', entity: 'minecraft:frog', biomes: ['minecraft:desert'], weight: 7, minCount: 1, maxCount: 2, cost: { energyBudget: 0.3, charge: 0.4 } }),
  R({ id: 'norabbit', mode: 'remove', entity: 'minecraft:rabbit', biomes: ['minecraft:desert'] }),
] };
// 0.8.2 — Underground: dimensão própria (continentes) com presets Lush + Dripstone + Crystal (cheese/espaguete/fissura/túnel),
// biomas subterrâneos por profundidade (24 blocos) e aquífero neutro.
p.dimensions.push(createDimension('wf_presets:underground', {}, 'worldforge:continents'));
for (const k of ['lush', 'dripstone', 'crystal'] as const) p = applyUndergroundPreset(p, 'wf_presets:underground', k).project;
const ug = p.dimensions.find((d) => d.id === 'wf_presets:underground')!;
if (ug.preset.type !== 'worldforge:imported') ug.preset.params.aquifer = { enabled: true, floodedness: 0, spread: 1, barrier: 1, lava: false };
const ugParams = ug.preset.type !== 'worldforge:imported' ? ug.preset.params : null;
const undergroundExpect = {
  dim: 'underground', seaLevel: ugParams!.seaLevel,
  generators: ugParams!.caveGenerators.map((g) => ({ id: g.id, shape: g.shape, minY: g.minY, maxY: g.maxY, density: caveDensity('wf_presets', 'underground', g).density })),
  caveBiomes: ugParams!.undergroundBiomes.map((b) => b.biome),
  features: vegetationOf(p).filter((v) => v.kind === 'cave' && v.cave!.form !== 'feature').map((v) => ({ id: `wf_presets:veg_${v.id}`, biome: v.biomes[0], surface: v.cave!.surface, step: v.cave!.step })),
};
// 0.8.3 — Advanced Terrain: continentes + modificadores (colinas, cristas, planaltos max, vales) + clima avançado com
// intervalo explícito de erosão (badlands) + bioma subterrâneo (preservação da 0.8.2).
p.dimensions.push(createDimension('wf_presets:relief', {}, 'worldforge:continents'));
const rel = p.dimensions.find((d) => d.id === 'wf_presets:relief')!;
if (rel.preset.type === 'worldforge:imported') throw new Error('relief');
const rp = rel.preset.params;
rp.relief = [newReliefModifier('hills', []), { ...newReliefModifier('ridges', []), frequency: 1 }, newReliefModifier('plateaus', []), newReliefModifier('valleys', [])];
rp.climate = { ...rp.climate, enabled: true, erosion: { scale: 384, amplitude: 1, shift: 0 } };
rp.extraBiomes = [{ biome: 'minecraft:desert', zone: 'land', temperature: 0.6, humidity: -0.6 }, { biome: 'minecraft:badlands', zone: 'land', temperature: 0, humidity: 0, intervals: { erosion: [0.3, 2] } }];
rp.undergroundBiomes = [{ biome: 'minecraft:dripstone_caves', minDepth: 32, temperature: 0, humidity: 0 }];
const reliefExpect = { dim: 'relief', seaLevel: rp.seaLevel, h0: rp.seaLevel + rp.baseHeight - rp.islandHeight * rp.islandThreshold + 0.5, amp: rp.islandHeight, floor: rp.seaLevel - rp.oceanDepth, last: `wf_presets:relief/relief_${rp.relief[rp.relief.length - 1].id}`, explicit: 'minecraft:badlands', erosionMin: 0.3, caveBiome: 'minecraft:dripstone_caves' };
// 0.8.4 — Dimension Properties: presets em dimensões existentes (dimension_type não altera o terreno) + casos para o codec real.
p = applyDimensionTypePreset(p, 'wf_presets:flat', 'eternal_day');
p = applyDimensionTypePreset(p, 'wf_presets:mountains', 'nether');
p = applyDimensionTypePreset(p, 'wf_presets:floating_islands', 'end');
p = setDimensionTypeField(p, 'wf_presets:floating_islands', 'logical_height', 256);
const ow = buildDimensionType(-64, 384, {});
const dtCases: Record<string, unknown>[] = [
  ...Object.values(DIMENSION_TYPE_PRESETS).map((x) => buildDimensionType(-64, 384, x.values)),
  { ...ow, monster_spawn_light_level: 16 }, { ...ow, monster_spawn_light_level: { type: 'minecraft:uniform', min_inclusive: 5, max_inclusive: 2 } },
  { ...ow, monster_spawn_light_level: { type: 'minecraft:constant', value: 3 } }, { ...ow, monster_spawn_block_light_limit: 16 },
  { ...ow, coordinate_scale: 0 }, { ...ow, logical_height: 400 }, { ...ow, height: 392, logical_height: 100 }, { ...ow, min_y: 1856 },
  { ...ow, infiniburn: 'minecraft:infiniburn_overworld' }, { ...ow, ambient_light: 'x' }, { ...ow, has_skylight: 'yes' }, { ...ow, effects: 'Bad Id' },
  { ...ow, min_y: -2048 }, (({ has_raids: _r, ...o }) => o)(ow), (({ effects: _e, ...o }) => o)(ow), { ...ow, fixed_time: -5 },
];
const dimTypeExpect = { fixed: { flat: 6000, mountains: 18000, floating_islands: 6000 }, cases: dtCases.map((json) => ({ json, ok: validateDimensionTypeJson(json).length === 0 })) };
const errors = validateProject(p).filter((i) => i.level === 'error');
if (errors.length) { console.error(errors); process.exit(1); }
rmSync(out, { recursive: true, force: true });
for (const [k, v] of Object.entries(minecraftExport(p, bins))) {
  if (!k.startsWith('datapack/')) continue;
  const dest = join(out, k.slice('datapack/'.length));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, v);
}
// Expectativas para o teste Java: hash do Preview (= ClientWorlds.hash), sha do NBT, candidatos random_spread do editor.
const candidates = [];
for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) candidates.push({ rx: i, rz: j, ...spreadCandidate(1337n, spread, i, j) });
writeFileSync(join(out, 'wf-expect.json'), JSON.stringify({ seed: '1337', previewHash: datapackHash(previewDatapackFiles(p, bins), '1337'), nbtSha256: sha256(tower), nbtPath: 'data/wf_presets/structure/tower.nbt', goldBlocks: 12, candidates, assembly: { structure: `wf_presets:${asm.structureId}`, variant: 'wf_presets:wf_variant/village_street_end', templates: piecesOf(p).length }, underground: undergroundExpect, relief: reliefExpect, dimType: dimTypeExpect }));
console.log(`datapack: ${out} (${p.dimensions.length} dimensões)`);
