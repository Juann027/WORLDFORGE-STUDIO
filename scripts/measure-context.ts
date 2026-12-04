// 1.4: medição de contexto para operações pequenas de worldgen (Inverted Realm). Determinístico, sem rede.
// Tokens ≈ caracteres/4 (estimativa grosseira e conservadora para JSON; o tokenizador real varia).
// Uso: node --import tsx scripts/measure-context.ts [--md docs/TOKEN_EFFICIENCY.md]
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { aiContextExport, applyWorldgenPatch, buildResources, compositionKit, createProject, projectFromWorldgen, registryFor, serializeProject } from '@worldforge/project-core';
import { createMcp } from '../apps/editor/server/mcp';

const root = resolve(import.meta.dirname, '..');
const DP = join(root, 'examples/inverted-realm/original/datapack');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(DP).map((f) => ({ path: relative(DP, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));
const project = projectFromWorldgen(files.map((f) => ({ path: f.path, bytes: new TextEncoder().encode(f.text) })), { id: 'ir', name: 'Inverted Realm', namespace: 'respectcraft', source: 'RespectCraft datapack' }).project;

process.env.WF_HOME = mkdtempSync(join(tmpdir(), 'wfm-home-'));
process.env.WF_WORKSPACE = mkdtempSync(join(tmpdir(), 'wfm-ws-'));
process.env.WF_MCP_WRITE = '1';
mkdirSync(join(process.env.WF_WORKSPACE, 'projects', 'ir'), { recursive: true });
writeFileSync(join(process.env.WF_WORKSPACE, 'projects', 'ir', 'worldforge.project.json'), serializeProject(project));
const fresh = createProject({ id: 'fa', name: 'Fantasy', namespace: 'wf_fa' });
mkdirSync(join(process.env.WF_WORKSPACE, 'projects', 'fa'), { recursive: true });
writeFileSync(join(process.env.WF_WORKSPACE, 'projects', 'fa', 'worldforge.project.json'), serializeProject(fresh));
const mcp = createMcp(root);
const size = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v)).length;
const patchFile = (n: string) => JSON.parse(readFileSync(join(root, 'examples/inverted-realm/patches', n), 'utf8'));

const rows: [string, string, number][] = [];
const add = (group: string, what: string, v: unknown) => rows.push([group, what, size(v)]);

// Linha de base: o que um agente leria sem o WorldForge
add('sem WorldForge', 'datapack completo da dimensão (17 JSON) — mínimo a ler no repositório consumidor', files.map((f) => f.text).join('\n'));
add('sem WorldForge', 'projeto WorldForge inteiro (worldforge.project.json)', serializeProject(project));
add('sem WorldForge', 'AI Context export completo (1.2: regenerar Blueprint/pacote)', Object.values(aiContextExport(project)).map((v) => (typeof v === 'string' ? v : '')).join('\n'));

const sha = (await mcp.call('get_project_summary', { project: 'ir' }) as { sha256: string }).sha256;
add('descoberta (1× por sessão)', 'list_operations', await mcp.call('list_operations', {}));
add('descoberta (1× por sessão)', 'list_operations detail=component.shift', await mcp.call('list_operations', { detail: 'component.shift' }));
add('descoberta (1× por sessão)', 'get_project_summary', await mcp.call('get_project_summary', { project: 'ir' }));

const cases: [string, string[], string, number][] = [
  ['+20% árvores', ['@placed_feature/respectcraft:twisted_trees'], '02-more-trees.patch.json', 0],
  ['ilhas −15 blocos', [], '03-lower-islands.patch.json', 0],
  ['spawn ½ água-viva', ['biome:respectcraft:twisted_wilds#/spawners'], '04-fewer-jellyfish.patch.json', 0],
  ['masmorra rara', [], '06-rare-dungeon.patch.json', 0],
];
for (const [name, targets, file, depth] of cases) {
  if (targets.length) add(name, `get_worldgen_context ${targets.join(',')} depth=${depth}`, await mcp.call('get_worldgen_context', { project: 'ir', targets, depth }));
  else if (file.startsWith('03')) add(name, 'get_terrain_components (sem JSON do noise_settings)', await mcp.call('get_terrain_components', { project: 'ir', dimension: 'respectcraft:inverted_realm' }));
  const patch = patchFile(file);
  add(name, `patch enviado pela IA (${file})`, patch);
  add(name, 'resposta: propose_worldgen_patch', await mcp.call('propose_worldgen_patch', { project: 'ir', patch }));
}
void sha;

// ── 1.5: fluxo modular (módulos + parâmetros) × fluxo de baixo nível (JSON nativo / patches de recurso) ──
const ex = (n: string) => JSON.parse(readFileSync(join(root, 'examples', n), 'utf8'));
const asPatch = (doc: unknown) => ({ format: 'worldforge-patch', version: 1, ops: [{ op: 'composition.set', value: doc }] });
const nativeDiff = (a: typeof fresh, b: typeof fresh) => { const x = buildResources(a), y = buildResources(b); return Object.keys(y).filter((k) => x[k] !== y[k]).map((k) => y[k]); };
type Flow = { name: string; low: [string, number, number][]; mod: [string, number, number][] };
const flows: Flow[] = [];
const S = (v: unknown) => size(v);
{ // Caso A: dimensão de fantasia nova
  const doc = ex('composition/case-a-fantasy.composition.json');
  const after = applyWorldgenPatch(fresh, asPatch(doc)).project;
  const files = nativeDiff(fresh, after);
  const used = [...new Set(Object.values(doc).flatMap((v) => (Array.isArray(v) ? v.map((i: { module: string }) => i.module) : [])))];
  const schemas = await Promise.all(used.map((id) => mcp.call('get_worldgen_module', { id, paramsOnly: true })));
  flows.push({ name: 'Caso A — dimensão de fantasia nova', low: [[`JSON nativo a escrever (${files.length} arquivos: dimension, noise_settings, density functions, biomas, features, estruturas)`, files.join('\n').length, files.length]], mod: [
    ['list_worldgen_modules (índice compacto, 1 página)', S(await mcp.call('list_worldgen_modules', { limit: 60 })), 1],
    [`get_worldgen_module paramsOnly × ${used.length}`, schemas.reduce((n: number, x) => n + S(x), 0), used.length],
    ['documento worldforge-composition enviado', S(doc), 1],
    ['resposta propose_composition', S(await mcp.call('propose_composition', { project: 'fa', composition: doc })), 1],
  ] });
  const viaRecipe = ex('composition/case-a-recipe.composition.json');
  flows.push({ name: 'Caso A′ — mesma intenção via receita', low: [[`JSON nativo a escrever (${nativeDiff(fresh, applyWorldgenPatch(fresh, asPatch(viaRecipe)).project).length} arquivos)`, nativeDiff(fresh, applyWorldgenPatch(fresh, asPatch(viaRecipe)).project).join('\n').length, nativeDiff(fresh, applyWorldgenPatch(fresh, asPatch(viaRecipe)).project).length]], mod: [
    ['list_recipes', S(await mcp.call('list_recipes', {})), 1],
    ['documento (receita + params/overrides/disable)', S(viaRecipe), 1],
    ['resposta propose_composition', S(await mcp.call('propose_composition', { project: 'fa', composition: viaRecipe })), 1],
  ] });
  // edição incremental: densidade das ilhas + trepadeiras nas ilhas
  writeFileSync(join(process.env.WF_WORKSPACE!, 'projects', 'fa', 'worldforge.project.json'), serializeProject(after));
  const edit = ex('composition/case-a-edit.patch.json');
  const edited = applyWorldgenPatch(after, edit).project;
  const changed = nativeDiff(after, edited);
  flows.push({ name: 'Edição incremental (densidade das ilhas + trepadeiras)', low: [[`ler + reescrever os ${changed.length} arquivos nativos afetados`, changed.join('\n').length * 2, changed.length]], mod: [
    ['get_composition (contexto compacto)', S(await mcp.call('get_composition', { project: 'fa' })), 1],
    ['patch com 2 ops de módulo', S(edit), 1],
    ['resposta propose_composition', S(await mcp.call('propose_composition', { project: 'fa', ops: edit.ops })), 1],
  ] });
}
{ // Caso B: Inverted Realm (dimensão importada)
  const doc = ex('inverted-realm/compositions/ir-modules.composition.json');
  const changed = nativeDiff(project, applyWorldgenPatch(project, asPatch(doc)).project);
  flows.push({ name: 'Caso B — Inverted Realm: ilhas, cavernas, bioma, flora, ruína', low: [
    ['ler o datapack da dimensão (17 JSON)', files.map((f) => f.text).join('\n').length, 17],
    [`escrever ${changed.length} arquivos nativos novos/alterados`, changed.join('\n').length, changed.length]], mod: [
    ['list_worldgen_modules (índice compacto)', S(await mcp.call('list_worldgen_modules', { limit: 60 })), 1],
    ['get_terrain_components (faixas nativas, sem JSON)', S(await mcp.call('get_terrain_components', { project: 'ir', dimension: 'respectcraft:inverted_realm' })), 1],
    ['documento worldforge-composition enviado', S(doc), 1],
    ['resposta propose_composition', S(await mcp.call('propose_composition', { project: 'ir', composition: doc })), 1],
  ] });
}
const reg = registryFor(fresh);
const kitFull = S(compositionKit(reg)), kitCaves = S(compositionKit(reg, { task: 'caves' }));
const fmt15 = (n: number) => `${n.toLocaleString('pt-BR')} (≈${Math.ceil(n / 4).toLocaleString('pt-BR')} tok)`;
const md15 = ['## 1.5 — composição modular × baixo nível', '',
  'Mesmo método (caracteres; tokens ≈ caracteres/4 = **estimativa**, não contagem de tokenizador). "Baixo nível" = o JSON nativo que um agente teria de ler/escrever sem módulos (o que o compilador gera); "modular" = descoberta + documento/patch + resposta pelas ferramentas reais (MCP = /api/ai = `wf op`). Chamadas = ferramentas/arquivos.', '',
  '| Fluxo | Baixo nível | Arquivos | Modular | Chamadas | Modular / baixo nível |', '|---|---|---|---|---|---|',
  ...flows.map((f) => { const l = f.low.reduce((s, r) => s + r[1], 0), m = f.mod.reduce((s, r) => s + r[1], 0); return `| ${f.name} | ${fmt15(l)} | ${f.low.reduce((s, r) => s + r[2], 0)} | ${fmt15(m)} | ${f.mod.reduce((s, r) => s + r[2], 0)} | ${((m / l) * 100).toFixed(1)}% |`; }), '',
  '### Detalhe', '', '| Fluxo | Lado | Item | Tamanho |', '|---|---|---|---|',
  ...flows.flatMap((f) => [...f.low.map(([w, n]) => `| ${f.name} | baixo nível | ${w} | ${fmt15(n)} |`), ...f.mod.map(([w, n]) => `| ${f.name} | modular | ${w} | ${fmt15(n)} |`)]), '',
  `Creation Kit 2.0 (seção composition do kit.json): completo ${fmt15(kitFull)}; kit por tarefa \`caves\` ${fmt15(kitCaves)} (${((kitCaves / kitFull) * 100).toFixed(0)}%).`, '',
  'Observações: a descoberta (`list_worldgen_modules`) é paga 1× por sessão e domina os fluxos pequenos; com a biblioteca já conhecida (kit offline), o custo modular cai para documento + resposta. O baixo nível exclui o raciocínio sobre o noise router e a validação, que o compilador faz deterministicamente.', ''];

const fmt = (n: number) => `${n.toLocaleString('pt-BR')} (≈${Math.ceil(n / 4).toLocaleString('pt-BR')} tok)`;
const base = rows[0][2];
const totals = cases.map(([name]) => [name, rows.filter((r) => r[0] === name).reduce((s, r) => s + r[2], 0)] as const);
const md = [
  '# Eficiência de contexto (gerado por `scripts/measure-context.ts`)', '',
  'Caso: Inverted Realm (RespectCraft). Tamanhos em caracteres; tokens ≈ caracteres/4 (estimativa). Respostas = o que o agente recebe pelas ferramentas (MCP/API/CLI idênticos).', '',
  '| Grupo | Item | Tamanho |', '|---|---|---|',
  ...rows.map(([g, w, n]) => `| ${g} | ${w} | ${fmt(n)} |`), '',
  '## Total por operação (contexto + patch + resposta) vs. ler só o datapack da dimensão', '',
  '| Operação | Total | % do datapack |', '|---|---|---|',
  ...totals.map(([n, t]) => `| ${n} | ${fmt(t)} | ${((t / base) * 100).toFixed(1)}% |`), '',
  ...md15,
  'O datapack é um piso otimista: um agente sem WorldForge também precisaria localizar esses arquivos no repositório do mod, entender o noise router e regenerar/validar o JSON. Com o WorldForge, nada do repositório consumidor é lido nem compilado.', '',
];
const out = process.argv.includes('--md') ? process.argv[process.argv.indexOf('--md') + 1] : null;
if (out) writeFileSync(resolve(root, out), md.join('\n')); else console.log(md.join('\n'));
