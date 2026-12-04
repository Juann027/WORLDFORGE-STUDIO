// 1.4: fixture do teste nativo do Inverted Realm (bridge InvertedRealmNativeTest). Gera em bridge/build/wf-ir/:
//   original/  datapack exportado do projeto importado (sem mudanças)
//   shifted/   o mesmo após examples/inverted-realm/patches/03-lower-islands.patch.json (component.shift dy=-15)
//   allpatches/ os 6 patches de examples/inverted-realm/patches em ordem (codecs reais de bioma, dimensão, structure…)
//   composed/  1.5: examples/inverted-realm/compositions/ir-modules.composition.json (módulos sobre a dimensão importada)
// Só para o teste: IDs de bloco do RespectCraft (mod ausente no classpath) viram equivalentes vanilla e spawners do mod
// são esvaziados. Os arquivos de examples/ e o RespectCraft não são tocados.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { applyWorldgenPatch, minecraftExport, projectFromWorldgen, type Project } from '@worldforge/project-core';

const root = resolve(import.meta.dirname, '..');
const DP = join(root, 'examples/inverted-realm/original/datapack');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const project = projectFromWorldgen(walk(DP).map((f) => ({ path: relative(DP, f).replace(/\\/g, '/'), bytes: new Uint8Array(readFileSync(f)) })), { id: 'ir', name: 'Inverted Realm', namespace: 'respectcraft', source: 'fixture' }).project;
const STUB: Record<string, string> = { 'respectcraft:twisted_log': 'minecraft:dark_oak_log' };
const write = (p: Project, dir: string) => {
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(minecraftExport(p))) {
    if (!k.startsWith('datapack/') || typeof v !== 'string') continue;
    let t = v; for (const [a, b] of Object.entries(STUB)) t = t.split(`"${a}"`).join(`"${b}"`);
    if (k.includes('/worldgen/biome/')) { const j = JSON.parse(t); for (const c of Object.keys(j.spawners ?? {})) j.spawners[c] = j.spawners[c].filter((s: { type: string }) => !s.type.startsWith('respectcraft:')); t = JSON.stringify(j); }
    const f = join(dir, k.slice('datapack/'.length)); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t);
  }
};
const out = join(root, 'bridge/build/wf-ir');
write(project, join(out, 'original'));
write(applyWorldgenPatch(project, JSON.parse(readFileSync(join(root, 'examples/inverted-realm/patches/03-lower-islands.patch.json'), 'utf8'))).project, join(out, 'shifted'));
let all = project;
for (const f of readdirSync(join(root, 'examples/inverted-realm/patches')).sort()) all = applyWorldgenPatch(all, JSON.parse(readFileSync(join(root, 'examples/inverted-realm/patches', f), 'utf8'))).project;
write(all, join(out, 'allpatches'));
const comp = JSON.parse(readFileSync(join(root, 'examples/inverted-realm/compositions/ir-modules.composition.json'), 'utf8'));
write(applyWorldgenPatch(project, { format: 'worldforge-patch', version: 1, ops: [{ op: 'composition.set', value: comp }] }).project, join(out, 'composed'));
console.log(`fixture → ${out}`);
