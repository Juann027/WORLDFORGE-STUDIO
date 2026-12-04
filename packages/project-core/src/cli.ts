// CLI determinística: wf <new|validate|export|delta|plan-apply|apply|rollback> — mesmas funções do editor, sem IA.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCatalogs, listMods, searchCatalog, getContent, modSummary, refreshCatalog, validateRefs, catalogStatus, configuredBridge, instances, type Reference } from '../../../apps/editor/server/catalog';
import { catalogIssues } from '../../../apps/editor/server/worldgenWorkflow';
import { resolveWorkspace } from '../../../apps/editor/server/workspaceCore';
import type { ContentKind } from './schema';
import { apply, planApply, planText, checkedPath, readPackage, recover, rollback, type Layout } from './node/apply';
import { applyWorldgenPatch, changeSet, guessWorldgenPath, importEntries, projectFromWorldgen, selectiveExport, verifyRoundTrip, worldgenContext, EXPORT_MODES, type ExportMode, type ImportEntry } from './index';
import { configuredModule, discoverModules, exportRecipe, importLibrary, moduleSchema, recipeFromComposition, registryFor } from './composition';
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

const repoRoot = process.env.WF_ROOT ?? resolve(fileURLToPath(import.meta.url), '../../../..');
const catalogRoot = () => resolveWorkspace(repoRoot).root;
switch (cmd) {
  // 1.4: mesma operação do MCP e da API HTTP (/api/ai/call) — uma implementação. JSON inline ou @arquivo.json.
  case 'op': {
    const { createMcp } = await import('../../../apps/editor/server/mcp');
    const raw = args[1];
    const a = raw ? JSON.parse(raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw) : {};
    try { console.log(JSON.stringify(await createMcp(repoRoot).call(args[0] ?? 'list_operations', a))); }
    catch (e) { console.error(JSON.stringify({ level: 'error', message: (e as Error).message })); process.exitCode = 2; }
    break;
  }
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
  // 1.3 Lossless worldgen: importar datapack/pasta de recursos/ZIP/JSON avulso preservando tudo.
  case 'import-worldgen': {
    const out = opt('out', 'worldforge.project.json')!, ns = opt('ns');
    const entries: ImportEntry[] = [];
    const sources = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
    let hint: 'folder' | 'zip' = 'folder';
    for (const src of sources) {
      if (statSync(src).isDirectory()) { const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)])); for (const f of walk(src)) entries.push({ path: relative(src, f).replace(/\\/g, '/'), bytes: readFileSync(f) }); }
      else if (/\.(zip|jar)$/i.test(src)) { hint = 'zip'; const { default: JSZip } = await import('jszip'); const z = await JSZip.loadAsync(readFileSync(src)); for (const f of Object.values(z.files)) if (!f.dir) entries.push({ path: f.name, bytes: await f.async('uint8array') }); }
      else { const text = readFileSync(src, 'utf8'); const guess = opt('path') ?? guessWorldgenPath(JSON.parse(text), basename(src), ns ?? 'imported'); if (!guess) throw new Error(`${src}: tipo de worldgen não reconhecido; informe --path data/<ns>/…json`); entries.push({ path: guess, bytes: readFileSync(src) }); }
    }
    const into = opt('project');
    const r = into ? importEntries(load(into), entries, sources.join(', '), hint) : projectFromWorldgen(entries, { id: opt('id', (ns ?? 'imported').replace(/[^a-z0-9_-]/g, '_'))!, name: opt('name', 'Worldgen importado')!, namespace: ns ?? 'imported', source: sources.join(', '), hint });
    if (opt('seed')) for (const d of r.project.dimensions) if (d.preset.type === 'worldforge:imported') (d.preset as { seed: string }).seed = opt('seed')!;
    mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(out, serializeProject(r.project));
    const originals = Object.fromEntries(entries.filter((e) => e.path.endsWith('.json')).map((e) => [e.path.replace(/^.*?(data\/)/, 'data/'), new TextDecoder().decode(e.bytes)]));
    const rt = verifyRoundTrip(r.project, originals);
    console.log(JSON.stringify({ project: out, resources: r.resources, worldgen: r.worldgen, dimensions: r.dimensions, warnings: r.warnings, roundTrip: { files: rt.length, lossless: rt.filter((x) => x.ok).length, byteIdentical: rt.filter((x) => x.identicalBytes).length, problems: rt.filter((x) => !x.ok) } }, null, 1));
    break;
  }
  case 'changes': {
    const p = load(args[0]);
    const cs = changeSet(p).filter((c) => flag('all') || c.status !== 'native');
    for (const c of cs) console.log(`${c.status.padEnd(9)} ${c.path}`);
    if (!cs.length) console.log('sem modificações em relação ao original importado');
    break;
  }
  case 'patch': {
    const p = load(args[0]);
    const input = JSON.parse(readFileSync(args[1], 'utf8'));
    // 1.5: um worldforge-composition (offline/portátil) vira composition.set — mesmo compilador do editor e do MCP
    const r = applyWorldgenPatch(p, input?.format === 'worldforge-composition' ? { format: 'worldforge-patch', version: 1, ops: [{ op: 'composition.set', value: input }] } : input);
    for (const c of r.changes) console.log(`${c.op} ${c.resource} ${c.path.join('.')}: ${JSON.stringify(c.before ?? null).slice(0, 80)} → ${JSON.stringify(c.after ?? null).slice(0, 80)}`);
    for (const w of r.warnings) console.log(`AVISO ${w}`);
    const issues = validateProject(r.project).filter((i) => i.level === 'error');
    for (const i of issues) console.log(`ERRO ${i.path}: ${i.message}`);
    if (!flag('dry-run') && !issues.length) { const out = opt('out', args[0])!; r.project.meta.revision++; writeFileSync(out, serializeProject(r.project)); console.log(`${r.touched.length} recurso(s) alterado(s) → ${out}`); }
    process.exitCode = issues.length ? 1 : 0;
    break;
  }
  case 'modules': { // 1.5: biblioteca (offline) — wf modules [proj.json] [--category c] [--q t] [--id ns:id]
    const p = args[0] && !args[0].startsWith('--') ? load(args[0]) : createProject({ id: 'x', name: 'x', namespace: 'x' });
    const reg = registryFor(p);
    if (opt('id')) console.log(JSON.stringify(moduleSchema(reg, opt('id')!), null, 1));
    else { const r = discoverModules(reg, { category: opt('category'), q: opt('q'), limit: 100 }); for (const m of r.items) console.log(`${m.id.padEnd(40)} ${m.cat.padEnd(12)} ${m.ai}`); for (const x of reg.recipes()) console.log(`${x.id.padEnd(40)} recipe       ${x.ai ?? x.title}`); }
    break;
  }
  case 'recipe-save': { // wf recipe-save proj.json <composição> ns:id [--title t] — mesma lógica de save_recipe (MCP)
    const p = load(args[0]); const recipe = recipeFromComposition(p, args[1], { id: args[2], title: opt('title') });
    const r = applyWorldgenPatch(p, { format: 'worldforge-patch', version: 1, ops: [{ op: 'library.save', recipes: [recipe] }] });
    r.project.meta.revision++; writeFileSync(args[0], serializeProject(r.project)); console.log(`receita ${recipe.id} (${recipe.modules.length} instâncias) → ${args[0]}`);
    break;
  }
  case 'module-save': { // wf module-save proj.json <base ns:id> <novo ns:id> '{"param":valor}' [--title t] — módulo configurado (extends)
    const p = load(args[0]); const m = configuredModule(registryFor(p), args[1], args[2], JSON.parse(args[3] ?? '{}'), opt('title'));
    const r = applyWorldgenPatch(p, { format: 'worldforge-patch', version: 1, ops: [{ op: 'library.save', modules: [m] }] });
    r.project.meta.revision++; writeFileSync(args[0], serializeProject(r.project)); console.log(`módulo ${m.id} (extends ${args[1]}) → ${args[0]}`);
    break;
  }
  case 'recipe-export': { // wf recipe-export proj.json ns:id --out bundle.json
    const p = load(args[0]); const out = opt('out') ?? `${args[1].replace(/[:/]/g, '_')}.json`;
    writeFileSync(out, JSON.stringify(exportRecipe(registryFor(p), args[1], p.meta.namespace), null, 2) + '\n'); console.log(`→ ${out}`);
    break;
  }
  case 'recipe-import': { // wf recipe-import proj.json bundle.json [--out proj2.json]
    const p = load(args[0]); const r = importLibrary(p, JSON.parse(readFileSync(args[1], 'utf8')));
    const out = opt('out', args[0])!; r.project.meta.revision++; writeFileSync(out, serializeProject(r.project));
    console.log(`módulos: ${r.modules.join(', ') || '-'} · receitas: ${r.recipes.join(', ') || '-'}${r.remapped ? ` · namespace ${r.remapped} → ${p.meta.namespace}` : ''} → ${out}`);
    break;
  }
  case 'context': {
    const p = load(args[0]);
    const targets = (opt('target') ?? '').split(',').filter(Boolean);
    if (!targets.length) throw new Error('--target dimension:<id>|biome:<id>|@kind/ns:id|data/…json (separados por vírgula)');
    const ctx = worldgenContext(p, targets, { depth: Number(opt('depth', '2')) });
    const text = JSON.stringify(ctx, null, flag('pretty') ? 1 : 0);
    if (opt('out')) { writeFileSync(opt('out')!, text); console.log(`${ctx.resources.length} recursos, ${text.length} bytes → ${opt('out')}`); } else console.log(text);
    break;
  }
  case 'export': {
    const p = load(args[0]);
    const kind = opt('kind', 'minecraft');
    if ((EXPORT_MODES as readonly string[]).includes(kind!) && kind !== 'datapack') {
      const r = selectiveExport(p, kind as ExportMode, bins(args[0]));
      write(opt('out', `workspace/exports/${p.meta.id}/${kind}`)!, r.files);
      for (const c of r.changes.filter((x) => x.status !== 'native')) console.log(`${c.status.padEnd(9)} ${c.path}`);
      break;
    }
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
      '     wf creation-kit --out DIR [--task full|terrain|caves|biomes|vegetation|structures|population] | blueprint-validate FILE | blueprint-import FILE --out DIR [--project FILE | --ns ID] [--catalog ID]',
      '     wf catalog list|mods|search|get|summary|validate|refresh|status [--catalog id]',
      'uso: wf new <arquivo> [--ns n --name s --goal s] | validate <proj> | export <proj> --kind minecraft|ai|full|modified|mod|patch [--out d] | delta <base> <atual> [--out d]',
      '     wf import-worldgen <pasta|zip|json…> --ns <ns> [--out proj.json] [--project existente.json] [--seed n] [--path data/…json]  (sem perdas; relata ida-e-volta)',
      '     wf changes <proj> [--all] · wf patch <proj> <patch.json> [--dry-run] [--out f] · wf context <proj> --target dimension:<id>,biome:<id>,@kind/ns:id [--out f]',
      '     wf plan-apply <pacote> <consumidor> [--layout mod|datapack] [--allow-remove] [--allow-missing-deps] [--json]   (exit 2 = conflito, 3 = remoção a autorizar)',
      '     wf apply <pacote> <consumidor> [--expect-plan <sha256>] [mesmas opções]   ·   wf rollback <consumidor> [--id <applyId>]',
      '1.5: wf modules [proj] [--category c] [--q t] [--id ns:id] · wf patch <proj> <composição.json> · wf module-save <proj> <base> <ns:id> <json> · wf recipe-save <proj> <composição> <ns:id> · wf recipe-export <proj> <ns:id> --out f · wf recipe-import <proj> <pacote> [--out f]',
    ].join('\n'));
}
