// CLI determinística: wf <new|validate|export|delta|plan-apply|apply|rollback> — mesmas funções do editor, sem IA.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCatalogs, listMods, searchCatalog, getContent, modSummary, refreshCatalog, validateRefs, catalogStatus, configuredBridge, instances, type Reference } from '../../../apps/editor/server/catalog';
import { catalogIssues } from '../../../apps/editor/server/worldgenWorkflow';
import { resolveWorkspace } from '../../../apps/editor/server/workspaceCore';
import type { ContentKind } from './schema';
import { apply, planApply, planText, checkedPath, readPackage, recover, rollback, type Layout } from './node/apply';
import { sha256, aiContextExport, binaryResources, createProject, deltaExport, fullProjectExport, minecraftExport, parseProject, serializeProject, validateProject, type FileMap } from './index';

const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string, def?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name: string) => args.includes(`--${name}`);
const applyOpts = () => ({ layout: opt('layout') as Layout | undefined, allowRemove: flag('allow-remove'), allowMissingDeps: flag('allow-missing-deps'), adopt: opt('adopt') ? JSON.parse(readFileSync(opt('adopt')!, 'utf8')) as Record<string, string> : undefined });
const load = (f: string) => parseProject(readFileSync(f, 'utf8'));
/** Binários guardados em <pasta do projeto>/assets/<path> (NBTs de estruturas etc.). */
const bins = (f: string) => {
  const out: Record<string, Uint8Array> = {};
  for (const a of load(f).assets.filter(a=>a.stored)) {
    const path=checkedPath(dirname(f),'assets/'+a.path);
    const current=existsSync(path)?readFileSync(path):undefined;
    if(current && sha256(current)===a.sha256) out[a.path]=current;
    else if(/^[a-f0-9]{64}$/.test(a.sha256)) {
      const old=checkedPath(dirname(f),'asset-history/'+a.sha256);
      if(existsSync(old)) {const bytes=readFileSync(old);if(sha256(bytes)===a.sha256) out[a.path]=bytes;}
    }
  }
  return out;
};
function write(out: string, files: FileMap) {
  for (const [p, c] of Object.entries(files)) { const f = checkedPath(out, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); }
  console.log(`${Object.keys(files).length} arquivos → ${out}`);
}

const repoRoot = resolve(fileURLToPath(import.meta.url), '../../../..');
const catalogRoot = () => resolveWorkspace(repoRoot).root;
switch (cmd) {
  case 'creation-kit':
  case 'blueprint-validate':
  case 'blueprint-import': {
    try { await (await import('./node/portableCli')).portableCli(cmd,args,catalogRoot()); }
    catch(e) { console.error(JSON.stringify({level:'error',message:(e as Error).message})); process.exitCode=2; }
    break;
  }
  case 'catalog': {
    const root = catalogRoot(), id = opt('catalog', 'default')!;
    const sub = args[0], kind = opt('kind') as ContentKind | undefined;
    const query = {kind, q: opt('q'), ns: opt('ns'), mod: opt('mod'), registry: opt('registry'), tag: opt('tag'), property: opt('property'), value: opt('value'), offset: Number(opt('offset', '0')), limit: Number(opt('limit', '30'))};
    let result: unknown;
    const saved = () => listCatalogs(root).find(c => c.id === id);
    if (sub === 'list') result = {catalogs: listCatalogs(root), instances: instances()};
    else if (sub === 'mods') result = listMods(root, id, query);
    else if (sub === 'search') result = searchCatalog(root, id, query);
    else if (sub === 'get') result = getContent(root, id, kind!, args[1], query.registry, query.offset, query.limit);
    else if (sub === 'summary') result = modSummary(root, id, args[1]);
    else if (sub === 'validate') result = validateRefs(root, id, JSON.parse(readFileSync(args[1], 'utf8')) as Reference[]);
    else if (sub === 'refresh') {
      const instance = opt('instance') ?? saved()?.instance ?? 'default';
      result = await refreshCatalog(root, id, configuredBridge(repoRoot, instance), {instance, metadata: opt('metadata'), jars: opt('jars')?.split(',')});
    } else if (sub === 'status') {
      const s = saved();
      if (!s) throw new Error('Catalog not synchronized');
      try { result = await catalogStatus(root, id, configuredBridge(repoRoot, s.instance)); } catch { result = {...s, online: false}; }
    } else throw new Error('catalog list|mods|search|get|summary|validate|refresh|status');
    console.log(JSON.stringify(result));
    break;
  }
  case 'new': {
    const ns = opt('ns', 'wf_islands')!;
    const p = createProject({ id: opt('id', ns.replace(/[^a-z0-9_-]/g, '_'))!, name: opt('name', 'Ilhas Oceânicas')!, namespace: ns, goal: opt('goal', '') });
    const f = args[0] ?? 'worldforge.project.json';
    mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, serializeProject(p), { flag: 'wx' }); console.log(f);
    break;
  }
  case 'validate': {
    const p = load(args[0]);
    const issues = [...validateProject(p), ...catalogIssues(catalogRoot(), p, opt('catalog'))];
    for (const i of issues) console.log(`${i.level.toUpperCase()} ${i.path}: ${i.message}`);
    process.exitCode = issues.some((i) => i.level === 'error') ? 1 : 0;
    if (!issues.length) console.log('OK');
    break;
  }
  case 'calamidade-addon': {
    const { calamidadeAddon } = await import('./calamidadeAddon');
    const { default: JSZip } = await import('jszip');
    const p = load(args[0]);
    const zip = new JSZip();
    for (const [path, data] of Object.entries(calamidadeAddon(p, bins(args[0]))).sort(([a],[b]) => a < b ? -1 : 1))
      zip.file(path, data, { date: new Date('2020-01-01T00:00:00Z'), createFolders: false });
    const out = opt('out', p.meta.id + '-scenes.jar')!;
    mkdirSync(dirname(out), {recursive:true});
    writeFileSync(out, await zip.generateAsync({type:'nodebuffer', compression:'DEFLATE'}));
    console.log(out);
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
      '     wf creation-kit --out DIR | blueprint-validate FILE | blueprint-import FILE --out DIR [--project FILE | --ns ID] [--catalog ID]',
      '     wf catalog list|mods|search|get|summary|validate|refresh|status [--catalog id]',
      'uso: wf new <arquivo> [--ns n --name s --goal s] | validate <proj> | export <proj> --kind minecraft|ai|full [--out d] | delta <base> <atual> [--out d]',
      '     wf plan-apply <pacote> <consumidor> [--layout mod|datapack] [--allow-remove] [--allow-missing-deps] [--json]   (exit 2 = conflito, 3 = remoção a autorizar)',
      '     wf apply <pacote> <consumidor> [--expect-plan <sha256>] [mesmas opções]   ·   wf rollback <consumidor> [--id <applyId>]',
    ].join('\n'));
}
