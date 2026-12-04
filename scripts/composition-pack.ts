// 1.5 — datapack de composições para validação nos codecs reais (Bridge):
//   npx tsx scripts/composition-pack.ts && cd bridge && ./gradlew test --tests '*CompositionNativeTest*'
// Dimensões: Caso A (fantasia via módulos), as 3 receitas built-in e "lib_N" cobrindo TODOS os módulos da biblioteca.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { applyCompositionOp, compositionStore, createProject, minecraftExport, registryFor, validateProject, type Project } from '../packages/project-core/src/index';

const out = process.argv[2] ?? 'bridge/build/wf-packs/composition';
const doc = (o: Record<string, unknown>) => ({ format: 'worldforge-composition', version: 1, ...o });
const set = (p: Project, value: unknown) => applyCompositionOp(p, { op: 'composition.set', value }).project;
let p = createProject({ id: 'comp', name: 'Composição 1.5', namespace: 'wf_comp' });
p = set(p, doc({
  id: 'realm', dimension: 'realm', create: { preset: 'worldforge:continents' },
  terrain: [{ id: 'highlands', module: 'worldforge:fractured_highlands', amplitude: 65 }, { id: 'islands', module: 'worldforge:floating_islands', altitude: [170, 280], density: 0.35 }],
  underground: [{ id: 'caverns', module: 'worldforge:mega_caverns', size: 1.6 }, { id: 'crystals', module: 'worldforge:crystal_caverns' }],
  environment: [{ id: 'alien', module: 'worldforge:alien_forest', primary: true }, { id: 'waste', module: 'worldforge:desolate_wasteland' }, { id: 'sky', module: 'worldforge:floating_island_ecosystem', altitude: [170, 280] }],
  surface: [{ id: 'geology', module: 'worldforge:layered_geology' }],
  vegetation: [{ id: 'formations', module: 'worldforge:crystal_formations', biomes: ['@alien'] }],
  structures: [{ id: 'ruins', module: 'worldforge:rare_ruins', spacing: 24 }],
  population: [{ id: 'fauna', module: 'worldforge:biome_spawns', biomes: ['@waste'] }],
}));
const reg = registryFor(p);
for (const r of reg.recipes()) { const id = r.id.split(':')[1]; p = set(p, doc({ id, dimension: id, create: r.create ?? { preset: 'worldforge:continents' }, modules: [{ id: id.split('_')[0].slice(0, 6), recipe: r.id }] })); }
// Cobertura da biblioteca: cada módulo entra na primeira dimensão lib_N onde compila sem erro (slots exclusivos/conflitos).
const libs: { id: string; modules: { id: string; module: string }[] }[] = [];
const failed: string[] = [];
for (const m of reg.modules()) {
  const inst = { id: m.id.split(':')[1].slice(0, 30), module: m.id };
  let placed = false;
  for (let i = 0; i <= libs.length && !placed; i++) {
    const l = libs[i] ?? { id: `lib_${i}`, modules: [] };
    try {
      const next = set(p, doc({ id: l.id, dimension: l.id, create: { preset: 'worldforge:continents' }, modules: [...l.modules, inst] }));
      if (validateProject(next).some((x) => x.level === 'error')) continue;
      p = next; l.modules.push(inst); if (!libs[i]) libs.push(l); placed = true;
    } catch { /* tenta a próxima dimensão */ }
  }
  if (!placed) failed.push(m.id);
}
if (failed.length) { console.error('módulos sem composição válida:', failed); process.exit(1); }
const errors = validateProject(p).filter((i) => i.level === 'error');
if (errors.length) { console.error(errors); process.exit(1); }
rmSync(out, { recursive: true, force: true });
for (const [k, v] of Object.entries(minecraftExport(p, {}))) {
  if (!k.startsWith('datapack/')) continue;
  const dest = join(out, k.slice('datapack/'.length));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, v);
}
// Expectativas para o teste Java: faixas das ilhas, biomas e estruturas por dimensão.
const store = compositionStore(p);
const expect = Object.fromEntries(store.compositions.map((c) => {
  const d = p.dimensions.find((x) => x.id === c.dimension)!;
  const pr = (d.preset as { params?: Record<string, unknown> }).params ?? {};
  return [c.dimension.split(':')[1], {
    biomes: c.owned!.extraBiomes.concat(c.owned!.undergroundBiomes),
    structureSets: Object.keys(c.owned!.resources).filter((k) => k.includes('/worldgen/structure_set/')).map((k) => k.replace(/^data\/([^/]+)\/worldgen\/structure_set\/(.+)\.json$/, '$1:$2'))
      .concat(c.owned!.items.structure_set.map((s) => `wf_comp:${s}`)),
    floating: ((pr.components as { kind: string; yMin: number; yMax: number }[] | undefined) ?? []).filter((x) => x.kind === 'floating').map((x) => [x.yMin, x.yMax]),
    modules: Object.values(c.owned!.modules ?? {}),
  }];
}));
writeFileSync(join(out, 'wf-expect.json'), JSON.stringify({ seed: '1337', dims: expect, libraryModules: reg.modules().length }, null, 1));
console.log(`datapack: ${out} (${p.dimensions.length} dimensões; ${libs.length} dimensões de cobertura para ${reg.modules().length} módulos)`);
