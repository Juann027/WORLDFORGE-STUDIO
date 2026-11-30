// CLI determinística: wf <new|validate|export|delta|plan-apply|apply|rollback> — mesmas funções do editor, sem IA.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { apply, planApply, planText, checkedPath, readPackage, recover, rollback, type Layout } from './node/apply';
import { aiContextExport, binaryResources, createProject, deltaExport, fullProjectExport, minecraftExport, parseProject, serializeProject, validateProject, type FileMap } from './index';

const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string, def?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name: string) => args.includes(`--${name}`);
const applyOpts = () => ({ layout: opt('layout') as Layout | undefined, allowRemove: flag('allow-remove'), allowMissingDeps: flag('allow-missing-deps'), adopt: opt('adopt') ? JSON.parse(readFileSync(opt('adopt')!, 'utf8')) as Record<string, string> : undefined });
const load = (f: string) => parseProject(readFileSync(f, 'utf8'));
/** Binários guardados em <pasta do projeto>/assets/<path> (NBTs de estruturas etc.). */
const bins = (f: string) => {
  const out: Record<string, Uint8Array> = {};
  for (const a of load(f).assets) { const b = checkedPath(dirname(f), 'assets/' + a.path); if (a.stored && existsSync(b)) out[a.path] = new Uint8Array(readFileSync(b)); }
  return out;
};
function write(out: string, files: FileMap) {
  for (const [p, c] of Object.entries(files)) { const f = checkedPath(out, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); }
  console.log(`${Object.keys(files).length} arquivos → ${out}`);
}

switch (cmd) {
  case 'new': {
    const ns = opt('ns', 'wf_islands')!;
    const p = createProject({ id: opt('id', ns.replace(/[^a-z0-9_-]/g, '_'))!, name: opt('name', 'Ilhas Oceânicas')!, namespace: ns, goal: opt('goal', '') });
    const f = args[0] ?? 'worldforge.project.json';
    mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, serializeProject(p), { flag: 'wx' }); console.log(f);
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
    if (kind !== 'full') { const missing = binaryResources(p, b).missing; if (missing.length) throw new Error('NBT ausente ou inválido: ' + missing.join(', ')); }
    const files = kind === 'ai' ? aiContextExport(p, b) : kind === 'full' ? fullProjectExport(p, b) : minecraftExport(p, b);
    write(opt('out', `workspace/exports/${p.meta.id}/${kind}`)!, files);
    break;
  }
  case 'delta': {
    const d = deltaExport(load(args[0]), load(args[1]), bins(args[1]), bins(args[0]));
    write(opt('out', 'workspace/exports/delta')!, d.files);
    break;
  }
  // 0.9.2 Deterministic Apply: pacote = pasta de um export AI Context ou Delta; consumidor = mod (src/main/resources) ou datapack.
  case 'plan-apply': {
    const plan = planApply(readPackage(args[0]), args[1], applyOpts());
    console.log(flag('json') ? JSON.stringify(plan) : planText(plan));
    process.exitCode = plan.conflicts.length ? 2 : plan.needsAuthorization.length ? 3 : 0;
    break;
  }
  case 'apply': {
    try {
      const r = apply(readPackage(args[0]), args[1], { ...applyOpts(), expectPlanSha256: opt('expect-plan') });
      console.log(`${flag('json') ? JSON.stringify({ applyId: r.applyId, written: r.written, deleted: r.deleted, report: r.report }) : `aplicado ${r.applyId}: ${r.written} escritos, ${r.deleted} excluídos · relatório ${r.report} · desfazer: wf rollback ${args[1]}`}`);
    } catch (e) { console.error(String((e as Error).message)); process.exitCode = 2; }
    break;
  }
  case 'recover': {
    try { console.log(JSON.stringify(recover(args[0]))); } catch (e) { console.error(String((e as Error).message)); process.exitCode = 2; }
    break;
  }
  case 'rollback': {
    try { const r = rollback(args[0], opt('id')); console.log(`desfeito ${r.applyId}: ${r.restored} restaurados, ${r.removed} removidos`); }
    catch (e) { console.error(String((e as Error).message)); process.exitCode = 2; }
    break;
  }
  default:
    console.log([
      'uso: wf new <arquivo> [--ns n --name s --goal s] | validate <proj> | export <proj> --kind minecraft|ai|full [--out d] | delta <base> <atual> [--out d]',
      '     wf plan-apply <pacote> <consumidor> [--layout mod|datapack] [--allow-remove] [--allow-missing-deps] [--json]   (exit 2 = conflito, 3 = remoção a autorizar)',
      '     wf apply <pacote> <consumidor> [--expect-plan <sha256>] [mesmas opções]   ·   wf rollback <consumidor> [--id <applyId>]',
    ].join('\n'));
}
