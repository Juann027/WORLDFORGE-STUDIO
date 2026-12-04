// 1.4: medição de contexto para operações pequenas de worldgen (Inverted Realm). Determinístico, sem rede.
// Tokens ≈ caracteres/4 (estimativa grosseira e conservadora para JSON; o tokenizador real varia).
// Uso: node --import tsx scripts/measure-context.ts [--md docs/TOKEN_EFFICIENCY.md]
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { aiContextExport, projectFromWorldgen, serializeProject } from '@worldforge/project-core';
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
  'O datapack é um piso otimista: um agente sem WorldForge também precisaria localizar esses arquivos no repositório do mod, entender o noise router e regenerar/validar o JSON. Com o WorldForge, nada do repositório consumidor é lido nem compilado.', '',
];
const out = process.argv.includes('--md') ? process.argv[process.argv.indexOf('--md') + 1] : null;
if (out) writeFileSync(resolve(root, out), md.join('\n')); else console.log(md.join('\n'));
