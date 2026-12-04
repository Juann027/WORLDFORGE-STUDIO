// Servidor MCP local do WorldForge (0.9.2): JSON-RPC 2.0 via stdio (uma mensagem JSON por linha). Sem rede, sem comandos.
// Leitura livre dentro do workspace; escrita (patch_project, import_structure, apply_delta) só com opt-in
// (WF_MCP_WRITE=1 ou "mcp": {"allowWrite": true} em ~/.worldforge/config.json). Destinos de apply: só consumers autorizados.
// Respostas compactas: nada de bytes de NBT/texturas nem JSON grande — hashes, caminhos e contagens.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedPath } from '../../../packages/project-core/src/node/apply';
import { changeSet, worldgenContext, densityComponentsOf, PATCH_SCHEMA, MODULE_IDS, diffValues, importEntries, isTerrainDimension, parseProject, projectBiomes, serializeProject, validateProject, type Project } from '@worldforge/project-core';
import { applyFor, buildPackage, compactPlan, loadProject, planFor } from './projectService';
import { listCatalogs, listMods, searchCatalog, getContent, modSummary, refreshCatalog, validateRefs, configuredBridge, instances, catalogStatus, type Search, type Reference } from './catalog';
import { CREATE_KINDS, createWorldgen, withCatalog, issues, catalogIssues } from './worldgenWorkflow';
import { CONTENT_KINDS, type ContentKind } from '@worldforge/project-core';
import { readUserConfig, resolveWorkspace, shaHex, writeProjectChecked } from './workspaceCore';
import { checkPatch, compactChanges, decide, getProposal, listProposals, propose } from './proposals';
import { PATCH_OPS, dimensionSeed, isImportedDimension, importedDimensionResources, previewDatapackFiles } from '@worldforge/project-core';
import { compositionTools } from './compositionTools';
import { densitySection, densityComponents, getAt, previewTerrain, type TerrainPresetType } from '@worldforge/worldgen';

const VERSION = '1.5.0';
const MAX_TEXT = 16 * 1024;
type Json = Record<string, unknown>;
/** write = grava no projeto/consumidor; human = decisão do usuário (editor) ou escrita habilitada; game = age no Minecraft em execução. */
export type Tool = { name: string; description: string; write?: boolean; human?: boolean; game?: boolean; inputSchema: Json; run: (a: Json) => unknown };

const str = (d: string, extra: Json = {}) => ({ type: 'string', description: d, ...extra });
const PROJECT = str('ID do projeto no workspace (list_projects)', { pattern: '^[a-z0-9_-]{1,64}$' });
const obj = (properties: Json, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

/** Valor em `path` ("a.b[0].c" ou "/a/b/0/c"). */
function at(v: unknown, path?: string): unknown {
  if (!path) return v;
  const parts = path.startsWith('/') ? path.slice(1).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~')) : path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  for (const p of parts) { if (v === null || typeof v !== 'object') throw new Error(`caminho inexistente: ${path}`); v = (v as Record<string, unknown>)[p]; }
  return v;
}
/** Limita o tamanho: JSON grande vira um índice (chaves/tamanho) com dica para consultar por `path`. */
function compact(v: unknown): unknown {
  const t = JSON.stringify(v ?? null);
  if (t.length <= MAX_TEXT) return v;
  const index = Array.isArray(v) ? { length: v.length, sample: v.slice(0, 3).map((x) => (typeof x === 'object' && x ? Object.keys(x).slice(0, 12) : x)) }
    : typeof v === 'object' && v ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? `[${x.length}]` : typeof x === 'object' && x ? `{${Object.keys(x).length}}` : x])) : String(v).slice(0, 200);
  return { truncated: true, bytes: t.length, index, hint: 'Resposta grande: repita com "path" para um item (ex.: "ores[0]" ou "/dimensions/0/preset/params/relief").' };
}

/** Aplica operações JSON Pointer (RFC 6901 simplificado): set | remove | insert (em lista). */
function patch(p: Project, ops: { op: string; path: string; value?: unknown }[]): Project {
  const out = structuredClone(p) as unknown as Record<string, unknown>;
  for (const o of ops) {
    if (typeof o.path !== 'string' || !o.path.startsWith('/')) throw new Error(`path deve ser JSON Pointer: ${o.path}`);
    if (/^\/(meta\/id|formatVersion)(\/|$)/.test(o.path)) throw new Error(`campo protegido: ${o.path}`);
    if (JSON.stringify(o.value ?? null).length > 256 * 1024) throw new Error('valor grande demais (use import_structure para binários)');
    const parts = o.path.slice(1).split('/').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (parts.some((part) => ['__proto__', 'constructor', 'prototype'].includes(part))) throw new Error('chave proibida');
    const key = parts.pop()!;
    const parent = parts.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), out);
    if (!parent || typeof parent !== 'object') throw new Error(`pai inexistente: ${o.path}`);
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('chave proibida');
    if (Array.isArray(parent)) {
      const i = key === '-' ? parent.length : Number(key);
      if (!Number.isInteger(i) || i < 0 || i > parent.length) throw new Error(`índice inválido: ${o.path}`);
      if (o.op === 'remove') parent.splice(i, 1); else if (o.op === 'insert' || key === '-') parent.splice(i, 0, o.value); else parent[i] = o.value;
    } else if (o.op === 'remove') delete (parent as Record<string, unknown>)[key];
    else (parent as Record<string, unknown>)[key] = o.value;
  }
  return parseProject(JSON.stringify(out)); // revalida o formato (migração/padrões)
}

function summary(p: Project, sha: string) {
  const issues = validateProject(p);
  const m = p.modules as Record<string, unknown>;
  const count = (k: string, f: string) => ((m[k] as Record<string, unknown[]> | undefined)?.[f]?.length ?? 0);
  return {
    id: p.meta.id, name: p.meta.name, namespace: p.meta.namespace, goal: p.meta.goal, revision: p.meta.revision, sha256: sha,
    dimensions: p.dimensions.map((d) => ({ id: d.id, preset: d.preset.type, ...(isTerrainDimension(d) ? { relief: d.preset.params.relief.length, caveGenerators: d.preset.params.caveGenerators.length, climate: d.preset.params.climate.enabled } : {}) })),
    modules: { ores: count('ores', 'ores'), structures: count('structures', 'structures'), structureSets: count('structures', 'sets'), vegetation: count('vegetation', 'items'), mobSpawns: count('mob_spawns', 'rules') },
    biomes: projectBiomes(p).map((b) => b.id),
    assets: p.assets.map((a) => ({ path: a.path, kind: a.kind, sha256: a.sha256.slice(0, 16), size: a.size, stored: !!a.stored })),
    resources: Object.keys(p.resources).length,
    issues: { errors: issues.filter((i) => i.level === 'error').length, warnings: issues.filter((i) => i.level === 'warning').length, first: issues.slice(0, 5).map((i) => `${i.level}: ${i.path}: ${i.message}`) },
    modulesForGetModule: ['meta', 'dimensions', 'dimension:<id>', 'biomes', 'biome:<id>', 'ores', 'structures', 'vegetation', 'mob_spawns', 'calamidade', 'assets', 'resources', 'dependencies'],
  };
}

export function createMcp(repoRoot: string) {
  const root = () => resolveWorkspace(repoRoot).root;
  const canWrite = () => process.env.WF_MCP_WRITE === '1' || readUserConfig().mcp?.allowWrite === true;
  const catalog = str('Catalog ID (list_catalogs)', {pattern: '^[a-z0-9_-]{1,64}$'});
  const kind = {type: 'string', enum: [...CONTENT_KINDS]};
  const page = {offset: {type: 'integer', minimum: 0}, limit: {type: 'integer', minimum: 1, maximum: 100}};
  const selected = (a: Json) => (a.catalog as string | undefined) ?? 'default';
  const tools: Tool[] = [
    { name: 'list_projects', description: 'Projetos do workspace (id, nome, namespace, revisão, sha256).', inputSchema: obj({}), run: () => {
      const d = join(root(), 'projects');
      if (!existsSync(d)) return [];
      return readdirSync(d).filter((id) => /^[a-z0-9_-]{1,64}$/.test(id) && existsSync(join(d, id, 'worldforge.project.json'))).map((id) => {
        const t = readFileSync(join(d, id, 'worldforge.project.json'), 'utf8'); const p = JSON.parse(t);
        return { id, name: p.meta?.name, namespace: p.meta?.namespace, revision: p.meta?.revision, sha256: shaHex(t) };
      });
    } },
    { name: 'get_project_summary', description: 'Resumo compacto: dimensões, contagens por módulo, biomas, assets (só hashes), problemas. Use antes de get_module.', inputSchema: obj({ project: PROJECT }, ['project']), run: (a) => { const l = loadProject(root(), a.project as string); return summary(l.project, l.sha256); } },
    { name: 'get_module', description: 'Um módulo do projeto sem carregar o resto. module: meta|dimensions|dimension:<id>|biomes|biome:<id>|ores|structures|vegetation|mob_spawns|calamidade|assets|resources|dependencies. "path" seleciona um item (ex.: "ores[0]").', inputSchema: obj({ project: PROJECT, module: str('módulo'), path: str('caminho dentro do módulo (opcional)') }, ['project', 'module']), run: (a) => {
      const { project: p } = loadProject(root(), a.project as string);
      const mod = a.module as string;
      let v: unknown;
      if (mod === 'meta') v = p.meta;
      else if (mod === 'dimensions') v = p.dimensions.map((d) => ({ id: d.id, preset: d.preset.type }));
      else if (mod.startsWith('dimension:')) v = p.dimensions.find((d) => d.id === mod.slice(10)) ?? (() => { throw new Error(`dimensão inexistente: ${mod.slice(10)}`); })();
      else if (mod === 'biomes') v = projectBiomes(p).map((b) => ({ id: b.id, path: b.path }));
      else if (mod.startsWith('biome:')) v = projectBiomes(p).find((b) => b.id === mod.slice(6))?.json ?? (() => { throw new Error('bioma inexistente'); })();
      else if (mod === 'assets') v = p.assets.map((x) => ({ path: x.path, kind: x.kind, origin: x.origin, sha256: x.sha256, size: x.size, stored: !!x.stored }));
      else if (mod === 'resources') v = Object.entries(p.resources).map(([k, x]) => ({ path: k, sha256: shaHex(JSON.stringify(x)).slice(0, 16) }));
      else if (mod === 'dependencies') v = p.dependencies;
      else if ((MODULE_IDS as readonly string[]).includes(mod)) v = (p.modules as Record<string, unknown>)[mod] ?? null;
      else throw new Error(`módulo desconhecido: ${mod}`);
      return compact(at(v, a.path as string | undefined));
    } },
    { name: 'validate_project', description: 'Validação determinística (erros/avisos, até 50).', inputSchema: obj({ project: PROJECT, catalog }, ['project']), run: (a) => {
      const is = issues(root(), loadProject(root(), a.project as string).project, a.catalog as string | undefined);
      return { errors: is.filter((i) => i.level === 'error').length, warnings: is.filter((i) => i.level === 'warning').length, issues: is.slice(0, 50).map((i) => ({ level: i.level, path: i.path, message: i.message })) };
    } },
    { name: 'patch_project', write: true, description: 'Altera o projeto com operações JSON Pointer. Exige expectedSha256 (de get_project_summary). Rejeita se criar novos erros de validação. dryRun=true só mostra o resultado.', inputSchema: obj({
      project: PROJECT, catalog, expectedSha256: str('sha256 atual do projeto', { pattern: '^[0-9a-f]{64}$' }), dryRun: { type: 'boolean' },
      operations: { type: 'array', minItems: 1, maxItems: 100, items: obj({ op: { type: 'string', enum: ['set', 'remove', 'insert'] }, path: str('JSON Pointer, ex.: /modules/ores/ores/0/count'), value: {} }, ['op', 'path']) },
    }, ['project', 'expectedSha256', 'operations']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256}); releia antes de alterar`);
      const next = withCatalog(root(), patch(l.project, a.operations as { op: string; path: string; value?: unknown }[]), a.catalog as string | undefined);
      const errs = (p: Project) => issues(root(), p).filter((i) => i.level === 'error').map((i) => `${i.path}: ${i.message}`);
      const before = new Set(errs(l.project)), added = errs(next).filter((e) => !before.has(e));
      if (added.length) throw new Error(`patch criaria erros de validação:\n- ${added.slice(0, 10).join('\n- ')}`);
      const changes = diffValues(l.project, next).slice(0, 30).map((c) => ({ op: c.op, path: c.path }));
      const warnings = catalogIssues(root(), next).slice(0, 30);
      if (a.dryRun) return { dryRun: true, changes, warnings };
      const saved = { ...next, meta: { ...next.meta, revision: l.project.meta.revision + 1 } };
      const sha = writeProjectChecked(l.dir, serializeProject(saved), l.sha256);
      return { revision: saved.meta.revision, sha256: sha, changes, warnings };
    } },
    { name: 'import_structure', write: true, description: 'Importa um Structure NBT de <workspace>/imports/ para o projeto (bytes ficam em assets/, nunca na resposta).', inputSchema: obj({ project: PROJECT, expectedSha256: str('sha256 atual do projeto', { pattern: '^[0-9a-f]{64}$' }), file: str('nome do arquivo .nbt dentro de <workspace>/imports/'), id: str('id da estrutura (a-z0-9_)', { pattern: '^[a-z0-9_]{1,64}$' }) }, ['project', 'expectedSha256', 'file']), run: (a) => {
      const imports = checkedPath(root(), 'imports'), f = checkedPath(imports, a.file as string);
      if (!f.startsWith(imports + sep) || !/\.nbt$/i.test(f) || !existsSync(f) || lstatSync(f).isSymbolicLink() || !lstatSync(f).isFile()) throw new Error(`arquivo .nbt não encontrado em ${imports} (sem subpastas fora, sem links)`);
      const bytes = new Uint8Array(readFileSync(f));
      if (bytes.length > 1024 * 1024) throw new Error('NBT acima de 1 MiB');
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256})`);
      const name = (a.id as string | undefined) ?? f.split(sep).pop()!.replace(/\.nbt$/i, '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
      const r = importEntries(l.project, [{ path: `data/${l.project.meta.namespace}/structure/${name}.nbt`, bytes }], f.split(sep).pop()!, 'file');
      for (const [path, b] of Object.entries(r.binaries)) { const t = checkedPath(l.dir, 'assets/' + path); if (!t.startsWith(resolve(l.dir, 'assets') + sep)) throw new Error('caminho inválido'); mkdirSync(join(t, '..'), { recursive: true }); if (existsSync(t) && shaHex(readFileSync(t)) !== shaHex(b)) throw new Error('NBT existente com hash diferente: use outro ID'); if (!existsSync(t)) writeFileSync(t, b, { flag: 'wx' }); }
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      const sha = writeProjectChecked(l.dir, serializeProject(saved), l.sha256);
      return { revision: saved.meta.revision, sha256: sha, assets: Object.keys(r.binaries).map((p) => ({ path: p, sha256: shaHex(r.binaries[p]).slice(0, 16), bytes: r.binaries[p].length })), warnings: r.warnings };
    } },
    // 1.3 Advanced Worldgen: contexto compacto, procedência nativa e patches cirúrgicos (sem acesso ao mod consumidor).
    { name: 'list_native_resources', description: 'Procedência de cada recurso de worldgen: native (importado intacto), modified, added, generated, removed; campos editáveis e preservados. status filtra.', inputSchema: obj({ project: PROJECT, status: { type: 'string', enum: ['native', 'modified', 'added', 'generated', 'removed'] } }, ['project']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      return changeSet(l.project).filter((c) => !a.status || c.status === a.status).map((c) => ({ path: c.path, status: c.status, kind: c.kind, id: c.id, editable: c.editable.slice(0, 8), preserved: c.preserved }));
    } },
    { name: 'get_worldgen_context', description: 'Contexto compacto para editar worldgen: só os alvos + dependências do projeto (sha256 de base, procedência, componentes de terreno) e o esquema do worldforge-patch. targets: dimension:<id> | biome:<id> | @kind/ns:id | data/…json; sufixo #/ponteiro devolve só o trecho (ex.: biome:ns:id#/spawners). schema=true inclui o esquema do patch (padrão: omitido; use list_operations).', inputSchema: obj({ project: PROJECT, targets: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'string' } }, depth: { type: 'integer', minimum: 0, maximum: 4 }, schema: { type: 'boolean' } }, ['project', 'targets']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      return { projectSha256: l.sha256, ...worldgenContext(l.project, a.targets as string[], { depth: a.depth as number | undefined, maxBytes: 60_000, schema: a.schema === true }) };
    } },
    { name: 'get_terrain_components', description: 'Componentes de terreno da final_density de uma dimensão (importada: ramos nativos com caminhos e parâmetros; gerada: lista do preset).', inputSchema: obj({ project: PROJECT, dimension: str('ID da dimensão'), detail: { type: 'integer', minimum: 0, maximum: 64 } }, ['project', 'dimension']), run: (a) => {
      // 1.4: compacto por padrão (rótulo, tipo, faixa Y); detail=<index> traz parâmetros e caminhos de um componente.
      const r = densityComponentsOf(loadProject(root(), a.project as string).project, a.dimension as string) as { components: Json[] } & Json;
      if (r.kind !== 'imported') return r;
      return { ...r, components: r.components.map((c) => (a.detail === c.index ? c : { index: c.index, label: c.label, kind: c.kind, combine: c.combine, yMin: c.yMin, yMax: c.yMax, noises: c.noises })), ...(a.detail === undefined ? { hint: 'detail=<index> para parâmetros; component.shift desloca uma faixa' } : {}) };
    } },
    { name: 'apply_worldgen_patch', write: true, description: 'Aplica um worldforge-patch (edição cirúrgica: set/scale/frequency/feature.*/carver.*/component.*/surface.*). Exige expectedSha256. Só os recursos citados mudam; rejeita conflito de base e novos erros de validação. dryRun=true mostra as mudanças.', inputSchema: obj({ project: PROJECT, expectedSha256: str('sha256 atual do projeto', { pattern: '^[0-9a-f]{64}$' }), patch: { type: 'object', description: JSON.stringify(PATCH_SCHEMA.ops).slice(0, 900) }, dryRun: { type: 'boolean' } }, ['project', 'expectedSha256', 'patch']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error(`conflito: projeto mudou (sha256 atual ${l.sha256}); releia antes de alterar`);
      const r = checkPatch(l.project, a.patch);
      const changes = compactChanges(r.changes);
      if (a.dryRun) return { dryRun: true, touched: r.touched, changes, warnings: r.warnings };
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      return { revision: saved.meta.revision, sha256: writeProjectChecked(l.dir, serializeProject(saved), l.sha256), touched: r.touched, changes, warnings: r.warnings };
    } },
    { name: 'export_modified', description: 'Gera em exports/<id>/modified o pacote só com recursos modificados/adicionados/removidos vs. o original importado (formato Delta; aplicável com plan_apply kind=modified).', inputSchema: obj({ project: PROJECT }, ['project']), run: (a) => {
      const pkg = buildPackage(root(), a.project as string, 'modified');
      const m = JSON.parse(pkg.files['manifest.json'] as string);
      return { dir: pkg.dir, operations: m.operations.map((o: Json) => ({ op: o.op, path: o.path })), unchangedFiles: m.unchangedFiles };
    } },
    { name: 'export_delta', description: 'Gera o Delta (base = delta-base.json) em exports/<id>/delta e devolve só operações e hashes.', inputSchema: obj({ project: PROJECT }, ['project']), run: (a) => {
      const pkg = buildPackage(root(), a.project as string, 'delta');
      const m = JSON.parse(pkg.files['manifest.json'] as string);
      return { dir: pkg.dir, operations: m.operations.map((o: Json) => ({ op: o.op, path: o.path })), changes: m.changes.length, changedPaths: m.changes.slice(0, 20).map((c: Json) => c.path), dependencies: m.dependencies.filter((d: Json) => d.kind === 'mod').map((d: Json) => d.id) };
    } },
    { name: 'plan_apply', description: 'Plano determinístico de aplicação (AI Context ou Delta) num consumidor AUTORIZADO; não escreve. Devolve planSha256 para apply_delta.', inputSchema: obj({ project: PROJECT, kind: { type: 'string', enum: ['ai', 'delta', 'modified'] }, consumer: str('nome do consumidor autorizado (config consumers)'), allowRemove: { type: 'boolean' }, adopt: { type: 'object', additionalProperties: { type: 'string', pattern: '^[0-9a-f]{64}$' } } }, ['project', 'kind', 'consumer']), run: (a) => compactPlan(planFor(root(), a as never)) },
    { name: 'apply_delta', write: true, description: 'Aplica o plano revisado (planSha256 de plan_apply). Interrompe em conflito antes de escrever; cria backup e relatório; desfazer: wf rollback <consumidor>.', inputSchema: obj({ project: PROJECT, kind: { type: 'string', enum: ['ai', 'delta', 'modified'] }, consumer: str('consumidor autorizado'), planSha256: str('planSha256 revisado', { pattern: '^[0-9a-f]{64}$' }), allowRemove: { type: 'boolean' }, adopt: { type: 'object', additionalProperties: { type: 'string', pattern: '^[0-9a-f]{64}$' } } }, ['project', 'kind', 'consumer', 'planSha256']), run: (a) => {
      const r = applyFor(root(), a as never);
      return { applyId: r.applyId, written: r.written, deleted: r.deleted, report: r.report, rollback: `npm run wf -- rollback "${r.plan.consumer}"` };
    } },
    { name: 'list_catalogs', description: 'List cached catalogs and configured Minecraft instance IDs.', inputSchema: obj({}), run: () => ({catalogs: listCatalogs(root()), instances: instances()}) },
    { name: 'list_mods', description: 'List installed mods and versions in a cached catalog.', inputSchema: obj({catalog, q: str('Mod ID query'), ...page}), run: a => listMods(root(), selected(a), a as Search) },
    { name: 'search_content', description: 'Search indexed Minecraft IDs and declared metadata. Use get_content for details. Tag membership can be incomplete.', inputSchema: obj({catalog, kind, q: str('Text'), ns: str('Namespace'), mod: str('Mod ID'), registry: str('Tag registry'), tag: str('Tag ID'), property: str('Block property'), value: str('Property value'), ...page}), run: a => {
      const {items, namespaces: _namespaces, ...result} = searchCatalog(root(), selected(a), a as Search);
      return {...result, items: items.map(e => ({id: e.id, kind: e.kind, mod: e.mod, version: e.modVersion, registry: e.registry, category: e.category, stale: e.stale, name: (e.semantic?.name ?? e.translation)?.slice(0, 100)}))};
    } },
    { name: 'get_content', description: 'Registry facts, block properties, natural entity category and declared semantic metadata for one ID.', inputSchema: obj({catalog, kind, id: str('Resource ID'), registry: str('Tag registry'), ...page}, ['kind', 'id']), run: a => getContent(root(), selected(a), a.kind as ContentKind, a.id as string, a.registry as string | undefined, a.offset as number | undefined, a.limit as number | undefined) },
    { name: 'get_mod_summary', description: 'Counts by registry and observed namespaces for one mod.', inputSchema: obj({catalog, mod: str('Mod ID')}, ['mod']), run: a => modSummary(root(), selected(a), a.mod as string) },
    { name: 'catalog_status', description: 'Compare cached catalog with configured live Bridge, if available.', inputSchema: obj({catalog}), run: async a => {
      const id = selected(a), cached = listCatalogs(root()).find(c => c.id === id);
      if (!cached) throw new Error('Catalog not synchronized');
      try { return await catalogStatus(root(), id, configuredBridge(repoRoot, cached.instance)); } catch { return {...cached, online: false}; }
    } },
    { name: 'refresh_catalog', write: true, description: 'Synchronize from a configured local Bridge. Optional metadata JSON and JAR filenames must be in workspace/imports.', inputSchema: obj({catalog, instance: str('Configured instance ID'), metadata: str('JSON filename'), jars: {type: 'array', maxItems: 16, items: {type: 'string'}}}), run: a => {
      const id = selected(a), instance = (a.instance as string | undefined) ?? listCatalogs(root()).find(c => c.id === id)?.instance ?? 'default';
      return refreshCatalog(root(), id, configuredBridge(repoRoot, instance), {instance, metadata: a.metadata as string | undefined, jars: a.jars as string[] | undefined});
    } },
    { name: 'validate_content_refs', description: 'Validate up to 100 typed IDs, blockstates and natural categories against cached registry facts; missing/stale data yields warnings.', inputSchema: obj({catalog, live: {type: 'boolean'}, refs: {type: 'array', minItems: 1, maxItems: 100, items: obj({id: str('Resource ID or blockstate'), kind, registry: str('Tag registry'), category: str('Natural entity category')}, ['id', 'kind'])}}, ['refs']), run: async a => {
      const id = selected(a);
      let confirmed = false;
      if (a.live) {
        try {
          const cached = listCatalogs(root()).find(c=>c.id===id);
          if (cached) { const status = await catalogStatus(root(), id, configuredBridge(repoRoot, cached.instance)); confirmed = status.online && !status.stale; }
        } catch { /* offline validation */ }
      }
      return {results: validateRefs(root(), id, a.refs as Reference[], confirmed), liveVerified: confirmed};
    } },
    { name: 'create_worldgen', write: true, description: 'Create dimension, biome, ore, vegetation, spawn, structure, structure_set or calamidade_scene using existing defaults and small overrides. Requires expectedSha256.', inputSchema: obj({project: PROJECT, expectedSha256: str('Current project SHA256', {pattern: '^[0-9a-f]{64}$'}), catalog, kind: {type: 'string', enum: [...CREATE_KINDS]}, id: str('New ID'), preset: str('Terrain preset / vegetation kind'), values: {type: 'object'}, dryRun: {type: 'boolean'}}, ['project', 'expectedSha256', 'kind', 'id']), run: a => {
      const l = loadProject(root(), a.project as string);
      if (l.sha256 !== a.expectedSha256) throw new Error('Conflict: project changed');
      const next = withCatalog(root(), createWorldgen(l.project, a.kind as string, a.id as string, a.values as Json | undefined, a.preset as string | undefined), a.catalog as string | undefined);
      const before = new Set(issues(root(), l.project).filter(i => i.level === 'error').map(i => i.path + ': ' + i.message));
      const errors = issues(root(), next).filter(i => i.level === 'error' && !before.has(i.path + ': ' + i.message));
      if (errors.length) throw new Error(JSON.stringify(errors.slice(0, 10)));
      const warnings = catalogIssues(root(), next).slice(0, 30);
      if (a.dryRun) return {dryRun: true, id: a.id, warnings};
      next.meta.revision = l.project.meta.revision + 1;
      return {id: a.id, revision: next.meta.revision, sha256: writeProjectChecked(l.dir, serializeProject(next), l.sha256), warnings};
    } },
    // ── 1.4: descoberta, propostas (humano no controle) e preview ─────────────────────────────────
    { name: 'list_operations', description: 'Capacidades: ferramentas (nome, obrigatórios, escrita) e operações do worldforge-patch. detail=<op> devolve a assinatura de uma operação. Chame uma vez por sessão.', inputSchema: obj({ detail: str('nome de operação do patch (opcional)') }), run: (a) => {
      if (a.detail) { const sig = (PATCH_SCHEMA.ops as Record<string, string>)[a.detail as string]; if (!sig) throw new Error(`operação desconhecida: ${String(a.detail)}`); return { op: a.detail, args: sig, envelope: PATCH_SCHEMA.envelope, resource: PATCH_SCHEMA.resource }; }
      return { version: VERSION, tools: tools.map((t) => `${t.name}(${((t.inputSchema as { required?: string[] }).required ?? []).join(',')})${t.write ? '!' : ''}${t.human ? '?' : ''}${t.game ? '~' : ''}`), legend: '! escrita opt-in · ? decisão do usuário · ~ age no Minecraft', patchOps: PATCH_OPS, semantic: ['frequency', 'component.shift', 'spawn.scale', 'spawn.set', 'biome.create', 'structure.add'], composition: 'list_worldgen_modules → get_worldgen_module(paramsOnly) → validate_composition → propose_composition (ops: module.add|set|remove|replace|enable|move)' };
    } },
    { name: 'propose_worldgen_patch', description: 'Propõe um worldforge-patch para o usuário revisar no editor (Propostas). Não altera o projeto; valida já (conflito/erros = recusa). Fluxo recomendado para IA.', inputSchema: obj({ project: PROJECT, patch: { type: 'object' }, title: str('título curto') }, ['project', 'patch']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      const p = propose(l.dir, l.project, l.sha256, a.patch, { title: a.title as string | undefined, author: 'mcp' });
      return { proposal: p.id, status: p.status, touched: p.touched, changes: p.changes, warnings: p.warnings };
    } },
    { name: 'list_proposals', description: 'Propostas do projeto (id, título, status, recursos tocados).', inputSchema: obj({ project: PROJECT, status: { type: 'string', enum: ['pending', 'approved', 'rejected'] } }, ['project']), run: (a) => listProposals(loadProject(root(), a.project as string).dir, a.status as never) },
    { name: 'get_proposal', description: 'Uma proposta: patch, mudanças compactas e se ainda aplica ao projeto atual.', inputSchema: obj({ project: PROJECT, proposal: str('id') }, ['project', 'proposal']), run: (a) => {
      const l = loadProject(root(), a.project as string), p = getProposal(l.dir, a.proposal as string);
      let applies = true, reason: string | undefined;
      try { checkPatch(l.project, p.patch); } catch (e) { applies = false; reason = (e as Error).message.slice(0, 300); }
      return { ...p, projectChanged: p.baseSha256 !== l.sha256, applies, ...(reason ? { reason } : {}) };
    } },
    { name: 'review_proposal', human: true, description: 'Decisão do usuário: approve (aplica e salva, revisão+1) ou reject. Pelo MCP exige escrita habilitada; no editor a aprovação entra no histórico (desfazível) e o usuário salva.', inputSchema: obj({ project: PROJECT, proposal: str('id'), decision: { type: 'string', enum: ['approve', 'reject'] }, note: str('observação') }, ['project', 'proposal', 'decision']), run: (a) => {
      const l = loadProject(root(), a.project as string);
      if (a.decision === 'reject') return decide(l.dir, a.proposal as string, 'rejected', a.note as string | undefined);
      const p = getProposal(l.dir, a.proposal as string);
      if (p.status !== 'pending') throw new Error(`proposta já ${p.status}`);
      const r = checkPatch(l.project, p.patch);
      const saved = { ...r.project, meta: { ...r.project.meta, revision: l.project.meta.revision + 1 } };
      const sha = writeProjectChecked(l.dir, serializeProject(saved), l.sha256);
      decide(l.dir, p.id, 'approved', a.note as string | undefined);
      return { proposal: p.id, status: 'approved', revision: saved.meta.revision, sha256: sha, touched: r.touched };
    } },
    { name: 'preview_approximate', description: 'Preview APROXIMADO (avaliador TS, não é o Minecraft): fração sólida por faixa de Y num corte X, componentes e topo médio. Para validar a forma após um patch, sem Minecraft.', inputSchema: obj({ project: PROJECT, dimension: str('ID da dimensão'), z: { type: 'integer' }, x0: { type: 'integer' }, width: { type: 'integer', minimum: 16, maximum: 2048 }, yStep: { type: 'integer', minimum: 2, maximum: 32 } }, ['project', 'dimension']), run: (a) => {
      const { project: p } = loadProject(root(), a.project as string);
      const d = p.dimensions.find((x) => x.id === a.dimension);
      if (!d) throw new Error(`dimensão inexistente: ${String(a.dimension)}`);
      if (isImportedDimension(d)) {
        const ns = importedDimensionResources(p, d.preset.source).noiseSettings;
        if (!ns) throw new Error('noise_settings externo: sem preview aproximado');
        const json = p.resources[ns], noise = getAt(json, ['noise']) as { min_y?: number; height?: number } | undefined;
        const fd = getAt(json, ['noise_router', 'final_density']), yStep = (a.yStep as number | undefined) ?? 8, width = (a.width as number | undefined) ?? 512;
        const env = { seed: dimensionSeed(d), functions: (id: string) => p.resources[`data/${id.split(':')[0]}/worldgen/density_function/${id.split(':')[1]}.json`] };
        const sec = densitySection(fd, env, { z: (a.z as number | undefined) ?? 0, x0: (a.x0 as number | undefined) ?? 0, cols: Math.ceil(width / 8), step: 8, minY: noise?.min_y ?? 0, height: noise?.height ?? 256, yStep });
        const bands: Record<string, number> = {};
        Array.from(sec.solidByRow).forEach((v, i) => { if (v > 0.005) bands[`y${sec.minY + i * yStep}`] = Math.round(v * 100) / 100; });
        const tops = sec.tops.filter((t): t is number => t !== null);
        return { source: 'approximate', dimension: d.id, solidFractionByY: bands, meanTop: tops.length ? Math.round(tops.reduce((s, t) => s + t, 0) / tops.length) : null, emptyColumns: sec.tops.length - tops.length,
          components: densityComponents(fd).components.map((c) => ({ index: c.index, label: c.label, yMin: c.yMin, yMax: c.yMax })), approximations: sec.approximations.slice(0, 5) };
      }
      if (!isTerrainDimension(d)) throw new Error('preset não suportado');
      const t = previewTerrain(d.preset.type as TerrainPresetType, d.id, d.preset.params, { centerX: (a.x0 as number | undefined) ?? 0, centerZ: (a.z as number | undefined) ?? 0, size: (a.width as number | undefined) ?? 512, step: 16 });
      const hs = Array.from(t.heights as ArrayLike<number>);
      return { source: 'approximate', dimension: d.id, preset: d.preset.type, height: { min: Math.min(...hs), max: Math.max(...hs), mean: Math.round(hs.reduce((s, h) => s + h, 0) / hs.length) }, components: (d.preset.params.components ?? []).map((c) => ({ id: c.id, kind: c.kind, yMin: c.yMin, yMax: c.yMax, enabled: c.enabled })) };
    } },
    { name: 'request_native_preview', game: true, description: 'Preview NATIVO: envia o datapack do projeto SALVO ao Bridge, que abre um mundo descartável wf-* no Minecraft aberto (sem recompilar o mod). Devolve o estado; acompanhe com native_preview_status.', inputSchema: obj({ project: PROJECT, dimension: str('ID da dimensão'), instance: str('instância configurada (padrão default)') }, ['project', 'dimension']), run: async (a) => {
      const l = loadProject(root(), a.project as string), d = l.project.dimensions.find((x) => x.id === a.dimension);
      if (!d) throw new Error(`dimensão inexistente: ${String(a.dimension)}`);
      const files = previewDatapackFiles(l.project, l.bins);
      const textBytes = Object.values(files).reduce((n, v) => n + (typeof v === 'string' ? Buffer.byteLength(v) : 0), 0);
      if (Object.keys(files).length > 2048 || textBytes > 4 * 1024 * 1024) throw new Error('preview excede 2048 arquivos ou 4 MiB de JSON');
      const st = await configuredBridge(repoRoot, (a.instance as string | undefined) ?? 'default').apply({ namespace: l.project.meta.namespace, dimension: d.id, seed: dimensionSeed(d), files });
      return { state: st.state, world: st.world, action: st.action, files: Object.keys(files).length, projectSha256: l.sha256 };
    } },
    { name: 'native_preview_status', description: 'Estado do preview nativo no Bridge (creating/opening/loading/ready/failed) e diagnóstico.', inputSchema: obj({ instance: str('instância configurada') }), run: async (a) => {
      try { const b = configuredBridge(repoRoot, (a.instance as string | undefined) ?? 'default'); const [st, hello] = await Promise.all([b.applyStatus(), b.hello().catch(() => null)]); return { online: true, ...st, minecraft: hello?.minecraft, loader: hello ? `${hello.loader} ${hello.loaderVersion}` : undefined, bridge: hello?.bridgeVersion, world: st.world }; }
      catch (e) { return { online: false, error: (e as Error).message }; }
    } },
    // ── 1.5: composição modular (módulos + receitas; o compilador gera o worldgen nativo) ─────────
    ...compositionTools(root),
  ];

  const validateArgs = (t: Tool, a: Json) => {
    const s = t.inputSchema as { properties: Record<string, Json>; required: string[] };
    for (const k of s.required) if (a[k] === undefined) throw new Error(`argumento obrigatório: ${k}`);
    for (const [k, v] of Object.entries(a)) {
      const d = s.properties[k];
      if (!d) throw new Error(`argumento desconhecido: ${k}`);
      if (d.type === 'string' && (typeof v !== 'string' || (d.pattern && !new RegExp(d.pattern as string).test(v)) || (d.enum && !(d.enum as string[]).includes(v)))) throw new Error(`argumento inválido: ${k}`);
      if (d.type === 'boolean' && typeof v !== 'boolean') throw new Error(`argumento inválido: ${k}`);
      if (d.type === 'object' && (!v || typeof v !== 'object' || Array.isArray(v))) throw new Error('argumento inválido: ' + k);
      if (d.type === 'integer' && (!Number.isSafeInteger(v) || typeof v !== 'number' || v < Number(d.minimum ?? -Infinity) || v > Number(d.maximum ?? Infinity))) throw new Error('Invalid integer: ' + k);
      if (d.type === 'array' && (!Array.isArray(v) || v.length > Number(d.maxItems ?? Infinity) || v.length < Number(d.minItems ?? 0))) throw new Error(`argumento inválido: ${k}`);
    }
  };

  /** Único ponto de execução: MCP, API HTTP (/api/ai) e CLI (wf op). human = requisição do editor local (usuário). */
  async function call(name: string, args: Json, o: { human?: boolean } = {}): Promise<unknown> {
    const t = tools.find((x) => x.name === name);
    if (!t) throw new Error(`ferramenta desconhecida: ${name} (list_operations)`);
    validateArgs(t, args);
    if ((t.write || ((t.human || t.game) && !o.human)) && !canWrite()) throw new Error('escrita desativada: habilite com WF_MCP_WRITE=1 ou "mcp": {"allowWrite": true} em ~/.worldforge/config.json' + (t.human ? ' — ou decida no editor (Propostas)' : ''));
    return t.run(args);
  }

  async function handle(msg: { id?: number | string; method: string; params?: Json }): Promise<Json | null> {
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
    if (msg.id === undefined) return null; // notificação
    switch (msg.method) {
      case 'initialize': return ok({ protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'worldforge', version: VERSION },
        instructions: 'WorldForge: para criar/expandir worldgen prefira módulos: list_worldgen_modules (compacto) → get_worldgen_module paramsOnly → validate_composition → propose_composition; edições pequenas = ops module.set. list_operations (uma vez) → list_projects → get_project_summary → get_worldgen_context (só os alvos). Mudanças: propose_worldgen_patch (o usuário aprova no editor) ou apply_worldgen_patch (opt-in + expectedSha256). Nunca regenere recursos inteiros; preview_approximate para conferir a forma; apply só em consumidores autorizados após plan_apply.' });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description + (t.write || t.human || t.game ? ' [escrita: opt-in]' : ''), inputSchema: t.inputSchema, annotations: { readOnlyHint: !t.write && !t.human && !t.game, destructiveHint: false, openWorldHint: false } })) });
      case 'tools/call': {
        const t = tools.find((x) => x.name === msg.params?.name);
        if (!t) return fail(-32602, `ferramenta desconhecida: ${String(msg.params?.name)}`);
        try {
          const args = (msg.params?.arguments ?? {}) as Json;
          validateArgs(t, args);
          const result = await call(t.name, args);
          return ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: Array.isArray(result) ? { items: result } : result, isError: false });
        } catch (e) { return ok({ content: [{ type: 'text', text: String((e as Error).message) }], isError: true }); }
      }
      default: return fail(-32601, `método não suportado: ${msg.method}`);
    }
  }
  return { handle, tools, call };
}

// Execução direta: stdio.
// Entradas: `tsx mcp.ts` / `node wf-mcp.mjs` (stdio) e `… call <ferramenta> '<json>'` (CLI de uma chamada, mesma lógica).
const ENTRY = /(?:^|[\\/])(?:mcp\.ts|wf-mcp\.mjs)$/.test(process.argv[1] ?? '');
const REPO = process.env.WF_ROOT ?? resolve(fileURLToPath(import.meta.url), '../../../..');
if (ENTRY && process.argv[2] === 'call') {
  const { call } = createMcp(REPO);
  const tool = process.argv[3] ?? 'list_operations';
  const args = process.argv[4] ? JSON.parse(process.argv[4].startsWith('@') ? readFileSync(process.argv[4].slice(1), 'utf8') : process.argv[4]) : {};
  call(tool, args).then((r) => process.stdout.write(JSON.stringify(r) + '\n'), (e) => { process.stderr.write(`${(e as Error).message}\n`); process.exit(1); });
} else if (ENTRY) {
  const { handle } = createMcp(REPO);
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let res: Json | null;
      try { res = await handle(JSON.parse(line)); } catch { res = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }; }
      if (res) process.stdout.write(JSON.stringify(res) + '\n');
    }
  });
  process.stderr.write(`[worldforge-mcp ${VERSION}] workspace ${resolveWorkspace(REPO).root}\n`);
}
