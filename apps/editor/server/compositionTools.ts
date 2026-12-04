// 1.5: operações semânticas da composição modular na API unificada (MCP = HTTP /api/ai = wf op).
// Só adaptadores: toda a lógica está em packages/project-core/src/composition (a mesma usada pelo editor).
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import {
  applyWorldgenPatch, compositionDoc, compositionPreview, compositionStore, discoverModules, exportRecipe, importLibrary, moduleSchema, normalizeComposition,
  compileComposition, recipeFromComposition, registryFor, serializeProject, buildResources, COMPOSITION_OPS_SCHEMA, type LibrarySource, type Project,
} from '@worldforge/project-core';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { loadProject } from './projectService';
import { checkPatch, compactChanges, propose } from './proposals';
import { shaHex, writeProjectChecked } from './workspaceCore';
import type { Tool } from './mcp';

type Json = Record<string, unknown>;
const str = (d: string, extra: Json = {}) => ({ type: 'string', description: d, ...extra });
const obj = (properties: Json, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const PROJECT = str('ID do projeto no workspace', { pattern: '^[a-z0-9_-]{1,64}$' });
const SHA = str('sha256 atual do projeto', { pattern: '^[0-9a-f]{64}$' });
const COMP = str('ID da composição (omitido = a única)', { pattern: '^[a-z][a-z0-9_]{0,31}$' });
const MID = str('ID do módulo (ns:nome)', { pattern: '^[a-z0-9_.-]+:[a-z0-9_./-]+$' });

/** Biblioteca do workspace: <workspace>/modules/*.json e <workspace>/recipes/*.json (módulo, receita ou pacote). */
export function workspaceLibrary(root: string): LibrarySource[] {
  const modules: unknown[] = [], recipes: unknown[] = [];
  for (const dir of ['modules', 'recipes']) {
    const d = join(root, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((x) => x.endsWith('.json')).slice(0, 256)) {
      const file = join(d, f);
      if (lstatSync(file).isSymbolicLink() || lstatSync(file).size > 512 * 1024) continue;
      try {
        const j = JSON.parse(readFileSync(file, 'utf8'));
        if (j.format === 'worldforge-library') { modules.push(...(j.modules ?? [])); recipes.push(...(j.recipes ?? [])); }
        else if (j.format === 'worldforge-recipe') recipes.push(j);
        else modules.push(j);
      } catch { /* arquivo inválido: ignorado (aparece em registry.warnings se o formato estiver errado) */ }
    }
  }
  return [{ origin: 'workspace', modules, recipes }];
}

/** Documento ou ops → patch (uma única forma de aplicar/propor). */
function toPatch(a: Json): Json {
  if (!!a.composition === !!a.ops) throw new Error('informe composition (documento) OU ops (operações de composição)');
  const ops = a.composition ? [{ op: 'composition.set', value: a.composition }] : (a.ops as Json[]);
  if (!Array.isArray(ops) || !ops.length || ops.length > 64) throw new Error('ops: 1..64');
  return { format: 'worldforge-patch', version: 1, description: (a.title as string | undefined) ?? 'Composição modular', ops };
}

export function compositionTools(root: () => string): Tool[] {
  const extra = () => workspaceLibrary(root());
  const reg = (p?: Project) => registryFor(p ?? ({ modules: {} } as unknown as Project), extra());
  const proj = (a: Json) => (a.project ? loadProject(root(), a.project as string) : undefined);
  const page = { offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } };
  return [
    { name: 'list_worldgen_modules', description: 'Descoberta compacta de módulos de worldgen (1 linha cada: id, categoria, capacidades, descrição curta). Filtros: category, capability (ex.: caves, terrain.upper), q; paginação. project inclui a biblioteca dele.', inputSchema: obj({ project: PROJECT, category: str('terrain|underground|environment|surface|vegetation|structures|population'), capability: str('capacidade'), q: str('texto'), origin: str('builtin|workspace|project'), ...page }), run: (a) => discoverModules(reg(proj(a)?.project), a as never) },
    { name: 'get_worldgen_module', description: 'Contrato de UM módulo sob demanda. paramsOnly=true devolve só {param:"tipo padrão [min..max] dica"}; advanced=false oculta avançados.', inputSchema: obj({ project: PROJECT, id: MID, paramsOnly: { type: 'boolean' }, advanced: { type: 'boolean' } }, ['id']), run: (a) => moduleSchema(reg(proj(a)?.project), a.id as string, { paramsOnly: a.paramsOnly as boolean | undefined, advanced: a.advanced as boolean | undefined }) },
    { name: 'list_recipes', description: 'Receitas disponíveis (id, descrição curta, parâmetros expostos, instâncias).', inputSchema: obj({ project: PROJECT }), run: (a) => reg(proj(a)?.project).recipes().map((r) => ({ id: r.id, ai: r.ai ?? r.title, params: Object.keys(r.params ?? {}), modules: r.modules.map((m) => `${m.id}=${m.module ?? '↳' + m.recipe}`), origin: r.origin })) },
    { name: 'get_recipe', description: 'Uma receita: parâmetros (compactos) e instâncias com os parâmetros que diferem do padrão.', inputSchema: obj({ project: PROJECT, id: MID }, ['id']), run: (a) => { const r = reg(proj(a)?.project).recipe(a.id as string); const { library: _l, ...rest } = r; return { ...rest, library: r.library?.map((m) => m.id) }; } },
    { name: 'get_composition', description: 'Contexto compacto das composições do projeto: instâncias (módulo + só parâmetros alterados), contagem do que foi gerado, sha da entrada. Sem JSON gerado.', inputSchema: obj({ project: PROJECT, composition: COMP }, ['project']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      const list = compositionStore(l.project).compositions.filter((c) => !a.composition || c.id === a.composition);
      return { projectSha256: l.sha256, compositions: list.map((s) => ({ ...compositionDoc(s), emitted: s.owned ? { components: s.owned.components.length, caves: s.owned.caveGenerators.length, relief: s.owned.relief.length, layers: s.owned.layers.length, biomes: s.owned.extraBiomes.length + s.owned.undergroundBiomes.length, items: Object.fromEntries(Object.entries(s.owned.items).map(([k, v]) => [k, v.length])), resources: Object.keys(s.owned.resources).length } : null })) };
    } },
    { name: 'validate_composition', description: 'Compila sem gravar (documento worldforge-composition ou ops de composição): diagnósticos concisos, instâncias, o que seria gerado e recursos nativos tocados. Use antes de propor.', inputSchema: obj({ project: PROJECT, composition: { type: 'object' }, ops: { type: 'array', maxItems: 64 } }, ['project']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (a.composition) {
        const r = compileComposition(l.project, normalizeComposition(a.composition, l.project.meta.namespace), { extra: extra() });
        const out = r.ok ? buildResources(r.project) : {};
        const before = r.ok ? buildResources(l.project) : {};
        const changed = Object.keys(out).filter((k) => out[k] !== before[k]);
        return { ok: r.ok, diagnostics: r.diagnostics.slice(0, 40).map((d) => `${d.level}: ${d.path}: ${d.message}`), instances: r.instances.map((i) => `${i.id}=${i.module}${i.enabled ? '' : '(off)'} ×${i.emitted}`), generated: { resources: changed.length, bytes: changed.reduce((n, k) => n + out[k].length, 0) }, touched: r.touched };
      }
      try { const r = checkPatch(l.project, toPatch(a)); return { ok: true, touched: r.touched, changes: compactChanges(r.changes, 20), warnings: r.warnings }; }
      catch (e) { return { ok: false, diagnostics: String((e as Error).message).split(/; |\n/).slice(0, 40) }; }
    } },
    { name: 'preview_composition', description: 'Preview APROXIMADO de uma composição salva: faixas de altitude (terreno/cavernas/vegetação), biomas e posições, materiais, estruturas (espaçamento), população e perfil de altura. Use request_native_preview para o Minecraft real.', inputSchema: obj({ project: PROJECT, composition: COMP }, ['project']), run: (a) => compositionPreview(loadProject(root(), a.project as string).project, a.composition as string | undefined) },
    { name: 'inspect_composition_output', description: 'Recursos nativos gerados/tocados por uma composição (caminho, sha256 curto, bytes); path devolve UM recurso (truncado se grande).', inputSchema: obj({ project: PROJECT, composition: COMP, path: str('data/<ns>/…json') }, ['project']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      const s = compositionStore(l.project).compositions.find((c) => !a.composition || c.id === a.composition);
      if (!s?.owned) throw new Error('composição inexistente');
      const built = buildResources(l.project);
      const own = new Set([...Object.keys(s.owned.resources), ...Object.keys(built).filter((k) => Object.values(s.owned!.items).flat().some((id) => k.includes(`/${id}.json`) || k.includes(`_${id}.json`)))]);
      if (a.path) { const t = built[a.path as string]; if (!t) throw new Error('recurso inexistente'); return t.length > 16384 ? { truncated: true, bytes: t.length, head: t.slice(0, 4000) } : JSON.parse(t); }
      return [...own].filter((k) => built[k]).sort().map((k) => ({ path: k, sha256: shaHex(built[k]).slice(0, 16), bytes: built[k].length }));
    } },
    { name: 'compose_worldgen', write: true, description: 'Aplica e salva uma composição (documento) ou ops de composição (module.add|set|remove|replace|enable|move, composition.set|remove, library.save). Exige expectedSha256; recompila só a composição afetada. dryRun mostra as mudanças.', inputSchema: obj({ project: PROJECT, expectedSha256: SHA, composition: { type: 'object' }, ops: { type: 'array', maxItems: 64 }, dryRun: { type: 'boolean' } }, ['project', 'expectedSha256']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256}); releia antes de alterar`);
      const r = checkPatch(l.project, toPatch(a));
      if (a.dryRun) return { dryRun: true, touched: r.touched, changes: compactChanges(r.changes, 20), warnings: r.warnings };
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      return { revision: saved.meta.revision, sha256: writeProjectChecked(l.dir, serializeProject(saved), l.sha256), touched: r.touched, warnings: r.warnings.slice(0, 20) };
    } },
    { name: 'propose_composition', description: 'Propõe uma composição (documento) ou ops de composição para revisão do usuário (editor › Propostas IA). Não altera o projeto; validada já.', inputSchema: obj({ project: PROJECT, composition: { type: 'object' }, ops: { type: 'array', maxItems: 64 }, title: str('título curto') }, ['project']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      const pr = propose(l.dir, l.project, l.sha256, toPatch(a), { title: a.title as string | undefined, author: 'mcp' });
      return { proposal: pr.id, status: pr.status, touched: pr.touched, changes: pr.changes.length, warnings: pr.warnings.slice(0, 10) };
    } },
    { name: 'save_recipe', write: true, description: 'Salva uma composição do projeto como receita reutilizável (biblioteca do projeto). Exige expectedSha256.', inputSchema: obj({ project: PROJECT, expectedSha256: SHA, composition: COMP, id: MID, title: str('título') }, ['project', 'expectedSha256', 'composition', 'id']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256})`);
      const recipe = recipeFromComposition(l.project, a.composition as string, { id: a.id as string, title: a.title as string | undefined });
      const r = applyWorldgenPatch(l.project, { format: 'worldforge-patch', version: 1, ops: [{ op: 'library.save', recipes: [recipe] }] });
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      return { recipe: recipe.id, modules: recipe.modules.length, revision: saved.meta.revision, sha256: writeProjectChecked(l.dir, serializeProject(saved), l.sha256) };
    } },
    { name: 'export_recipe', description: 'Exporta uma receita + módulos/receitas personalizados de que depende (worldforge-library) para exports/<projeto>/recipes/. Built-in não precisa.', inputSchema: obj({ project: PROJECT, id: MID }, ['project', 'id']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      const bundle = exportRecipe(reg(l.project), a.id as string, l.project.meta.namespace);
      const dir = checkedPath(root(), `exports/${l.project.meta.id}/recipes`); mkdirSync(dir, { recursive: true });
      const f = checkedPath(dir, `${(a.id as string).replace(/[:/]/g, '_')}.json`), text = JSON.stringify(bundle, null, 2) + '\n';
      writeFileSync(f, text);
      return { file: f, bytes: text.length, modules: bundle.modules.map((m) => m.id), recipes: bundle.recipes.map((r) => r.id) };
    } },
    { name: 'import_library', write: true, description: 'Importa módulo/receita/pacote (arquivo em <workspace>/imports/) para a biblioteca do projeto, remapeando o namespace de origem. Exige expectedSha256.', inputSchema: obj({ project: PROJECT, expectedSha256: SHA, file: str('arquivo .json em <workspace>/imports/') }, ['project', 'expectedSha256', 'file']), run: (a) => {
      const imports = checkedPath(root(), 'imports'), f = checkedPath(imports, a.file as string);
      if (!f.startsWith(imports + sep) || !f.endsWith('.json') || !existsSync(f) || lstatSync(f).isSymbolicLink() || lstatSync(f).size > 512 * 1024) throw new Error('arquivo .json (≤ 512 KiB) não encontrado em imports/');
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256})`);
      const r = importLibrary(l.project, JSON.parse(readFileSync(f, 'utf8')), extra());
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      return { modules: r.modules, recipes: r.recipes, remappedFrom: r.remapped, revision: saved.meta.revision, sha256: writeProjectChecked(l.dir, serializeProject(saved), l.sha256) };
    } },
    { name: 'composition_ops', description: 'Assinaturas das operações incrementais de composição (para ops/propose_composition).', inputSchema: obj({}), run: () => COMPOSITION_OPS_SCHEMA },
  ];
}
