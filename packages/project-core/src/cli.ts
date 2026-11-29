// CLI determinística: wf <new|validate|export|delta> — mesmas funções do editor, sem IA.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { aiContextExport, createProject, deltaExport, fullProjectExport, minecraftExport, parseProject, serializeProject, validateProject, type FileMap } from './index';

const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string, def?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const load = (f: string) => parseProject(readFileSync(f, 'utf8'));
/** Binários guardados em <pasta do projeto>/assets/<path> (NBTs de estruturas etc.). */
const bins = (f: string) => {
  const out: Record<string, Uint8Array> = {};
  for (const a of load(f).assets) { const b = join(dirname(f), 'assets', a.path); if (a.stored && existsSync(b)) out[a.path] = new Uint8Array(readFileSync(b)); }
  return out;
};
function write(out: string, files: FileMap) {
  for (const [p, c] of Object.entries(files)) { const f = join(out, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); }
  console.log(`${Object.keys(files).length} arquivos → ${out}`);
}

switch (cmd) {
  case 'new': {
    const ns = opt('ns', 'wf_islands')!;
    const p = createProject({ id: opt('id', ns.replace(/[^a-z0-9_-]/g, '_'))!, name: opt('name', 'Ilhas Oceânicas')!, namespace: ns, goal: opt('goal', '') });
    const f = args[0] ?? 'worldforge.project.json';
    mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, serializeProject(p)); console.log(f);
    break;
  }
  case 'validate': {
    const issues = validateProject(load(args[0]));
    for (const i of issues) console.log(`${i.level.toUpperCase()} ${i.path}: ${i.message}`);
    process.exitCode = issues.some((i) => i.level === 'error') ? 1 : 0;
    if (!issues.length) console.log('OK');
    break;
  }
  case 'export': {
    const p = load(args[0]);
    const kind = opt('kind', 'minecraft');
    const b = bins(args[0]);
    const files = kind === 'ai' ? aiContextExport(p, b) : kind === 'full' ? fullProjectExport(p, b) : minecraftExport(p, b);
    write(opt('out', `workspace/exports/${p.meta.id}/${kind}`)!, files);
    break;
  }
  case 'delta': {
    const d = deltaExport(load(args[0]), load(args[1]), bins(args[1]));
    write(opt('out', 'workspace/exports/delta')!, d.files);
    break;
  }
  default:
    console.log('uso: wf new <arquivo> [--ns n --name s --goal s] | validate <proj> | export <proj> --kind minecraft|ai|full [--out d] | delta <base> <atual> [--out d]');
}
