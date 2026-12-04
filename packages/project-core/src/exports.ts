import { generateTerrain, mergePreserving, stringifyResource } from '@worldforge/worldgen';
import { dimensionNoiseIds, dimensionReferencedIds, dimensionSeed, isTerrainDimension } from './dimensions';
import { isUnmodifiedThirdParty, unchangedNativeText } from './worldgenImport';
import { applyOres, oresOf, orePlans } from './ores';
import { applyStructures, authorizedTemplates as authorizedTemplatesMeta, binaryResources, structureIdsForAi, structureSetPlans, structuresOf } from './structures';
import { oreReferencedIds, structureReferencedIds, vegetationReferencedIds } from '@worldforge/worldgen';
import { applyVegetation, vegetationOf, vegetationPlans } from './vegetation';
import { applySpawns, spawnPlans, spawnReferencedIds, spawnRulesOf } from './mobSpawns';
import { calamidadeRequirements } from '@worldforge/calamidade';
import { diffValues, type ValueChange } from './diff';
import { EXPORTABLE_ORIGINS } from './importers';
import { serializeProject } from './project';
import { sha256 } from './sha256';
import { PROJECT_FILE, TARGET, type ContentRef, type Dependency, type Project } from './schema';

export const GENERATOR = 'worldforge-studio 1.3.0';
export type FileMap = Record<string, string | Uint8Array>;
/** Binários do projeto por caminho lógico (assets guardados). NBTs autorizados entram nos exports como arquivos. */
export type Binaries = Readonly<Record<string, Uint8Array>>;

const sortKeys = <T>(m: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Recursos Minecraft efetivos (caminhos relativos à raiz do pack/mod: data/... e assets/...).
 * Gerados pelos presets e mesclados sobre JSON importado, preservando campos desconhecidos.
 */
export function buildResources(p: Project): Record<string, string> {
  // Recursos de terceiros (JAR) intactos não são redistribuídos; só overrides modificados pelo usuário.
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(p.resources).filter(([k]) => !isUnmodifiedThirdParty(p, k)));
  for (const d of p.dimensions) {
    if (!isTerrainDimension(d)) continue; // importadas: JSON preservado verbatim em resources
    for (const [path, json] of Object.entries(generateTerrain(d.preset.type, d.id, d.preset.params))) {
      out[path] = path in p.resources ? mergePreserving(p.resources[path], json) : json;
    }
  }
  applyOres(p, out); // minérios: features + UNDERGROUND_ORES dos biomas do projeto + biome modifiers p/ externos
  applyVegetation(p, out); // vegetação: features + VEGETAL_DECORATION dos biomas do projeto + modifiers p/ externos
  applySpawns(p, out); // spawns: spawners/spawn_costs dos biomas do projeto + add/remove_spawns p/ externos
  applyStructures(p, out); // estruturas: template_pool de peça única + structure jigsaw + structure_set
  // 1.3: recurso importado inalterado sai com o texto original (byte a byte); modificado/gerado = serialização determinística.
  return sortKeys(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, unchangedNativeText(p, k, v) ?? stringifyResource(v)])));
}

const BUILTIN_NS = new Set(['minecraft', 'neoforge', 'c']);

/** IDs de outros mods referenciados pelo worldgen exportado (blocos/biomas), com o mod dono. */
export function moddedRefs(p: Project): { id: string; kind: string; mod: string; modVersion?: string; ownership?: ContentRef['ownership'] }[] {
  const own = new Set([p.meta.namespace, ...p.dimensions.map((d) => d.id.split(':')[0])]);
  const out = new Map<string, { id: string; kind: string; mod: string; modVersion?: string; ownership?: ContentRef['ownership'] }>();
  if (p.modules.calamidade.enabled && Array.isArray(p.modules.calamidade.scenes)) {
    for (const scene of p.modules.calamidade.scenes) {
      if (!scene || typeof scene !== 'object') continue;
      for (const field of ['dimension', 'geometry', 'texture'] as const) {
        const id = scene[field];
        if (typeof id !== 'string' || !id) continue;
        const ns = id.split(':')[0];
        if (own.has(ns) || BUILTIN_NS.has(ns)) continue;
        const ref = p.contentRefs?.[id];
        out.set(id, {id, kind: field, mod: ref?.mod ?? ns, modVersion: ref?.modVersion, ownership: ref?.ownership});
      }
    }
  }
  for (const d of p.dimensions) {
    const r = dimensionReferencedIds(d);
    for (const [kind, ids] of [['block', r.blocks], ['biome', r.biomes]] as const) for (const id of ids) {
      const [ns, path] = id.split(':');
      if (!path || BUILTIN_NS.has(ns) || own.has(ns) || out.has(id)) continue;
      if (kind === 'biome' && `data/${ns}/worldgen/biome/${path}.json` in p.resources && !isUnmodifiedThirdParty(p, `data/${ns}/worldgen/biome/${path}.json`)) continue; // fornecido pelo próprio projeto
      const ref = p.contentRefs?.[id];
      out.set(id, { id, kind, mod: ref?.mod ?? ns, ...(ref?.modVersion ? { modVersion: ref.modVersion } : {}), ...(ref?.ownership ? {ownership: ref.ownership} : {}) });
    }
  }
  for (const o of [...oresOf(p).map((x) => ({ enabled: x.enabled, r: oreReferencedIds(x) })), ...vegetationOf(p).map((x) => ({ enabled: x.enabled, r: vegetationReferencedIds(x) })), ...spawnRulesOf(p).map((x) => { const s = spawnReferencedIds(x); return { enabled: x.enabled, r: { blocks: [] as string[], tags: [] as string[], biomes: s.biomes, features: [] as string[], entities: s.entities } }; })]) {
    if (!o.enabled) continue;
    const r = o.r;
    for (const [kind, ids] of [['block', r.blocks], ['tag', r.tags], ['biome', r.biomes], ['placed_feature', r.features], ['entity', (r as { entities?: string[] }).entities ?? []]] as const) for (const id of ids) {
      const [ns, path] = id.split(':');
      if (!path || BUILTIN_NS.has(ns) || own.has(ns) || out.has(id)) continue;
      if (kind === 'biome' && `data/${ns}/worldgen/biome/${path}.json` in p.resources && !isUnmodifiedThirdParty(p, `data/${ns}/worldgen/biome/${path}.json`)) continue;
      const ref = p.contentRefs?.[id];
      out.set(id, { id, kind, mod: ref?.mod ?? ns, ...(ref?.modVersion ? { modVersion: ref.modVersion } : {}), ...(ref?.ownership ? {ownership: ref.ownership} : {}) });
    }
  }
  for (const s of structuresOf(p)) {
    if (!s.enabled) continue;
    const r = structureReferencedIds(s);
    for (const [kind, ids] of [['biome', r.biomes], ['structure_template', r.templates], ['structure', r.structures]] as const) for (const id of ids) {
      const [ns, path] = id.split(':');
      if (!path || BUILTIN_NS.has(ns) || own.has(ns) || out.has(id)) continue;
      if (kind === 'biome' && `data/${ns}/worldgen/biome/${path}.json` in p.resources && !isUnmodifiedThirdParty(p, `data/${ns}/worldgen/biome/${path}.json`)) continue;
      const ref = p.contentRefs?.[id];
      out.set(id, { id, kind, mod: ref?.mod ?? ns, ...(ref?.modVersion ? { modVersion: ref.modVersion } : {}), ...(ref?.ownership ? {ownership: ref.ownership} : {}) });
    }
  }
  // Catalog refs for imported resource JSON are included only when actually used.
  const visit = (v: unknown) => {
    if (typeof v === 'string') {
      const id = v.replace(/^#/, '').split('[')[0], ref = p.contentRefs?.[id];
      const ns = id.split(':')[0];
      if (ref && !BUILTIN_NS.has(ns) && !own.has(ns) && !out.has(id)) out.set(id, {id, kind: ref.kind, mod: ref.mod, modVersion: ref.modVersion, ownership: ref.ownership});
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  for (const [path,json] of Object.entries(p.resources)) if (!isUnmodifiedThirdParty(p,path)) visit(json);
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function effectiveDependencies(p: Project): Dependency[] {
  const deps = [...p.dependencies];
  const byMod = new Map<string, { ids: string[]; version?: string }>();
  for (const r of moddedRefs(p)) {
    if (BUILTIN_NS.has(r.mod) || r.ownership === 'unknown') continue;
    const e = byMod.get(r.mod) ?? { ids: [] };
    e.ids.push(r.id); e.version ??= r.modVersion;
    byMod.set(r.mod, e);
  }
  for (const [mod, e] of byMod) if (!deps.some((d) => d.id === mod)) {
    deps.push({ id: mod, kind: 'mod', versionRange: e.version ? `[${e.version},)` : '*', required: true, reason: `Referenciado: ${e.ids.slice(0, 5).join(', ')}${e.ids.length > 5 ? ` +${e.ids.length - 5}` : ''}` });
  }
  const cal = calamidadeRequirements(p.modules.calamidade);
  if (cal.dependency && !deps.some((d) => d.id === cal.dependency!.id)) deps.push({ kind: 'mod', ...cal.dependency });
  return deps;
}

function destinations(p: Project) {
  return { mod: 'src/main/resources/', datapack: `<mundo>/datapacks/${p.meta.namespace}/`, resourcepack: `resourcepacks/${p.meta.namespace}/` };
}

const byteLen = (c: string | Uint8Array) => (typeof c === 'string' ? new TextEncoder().encode(c).length : c.length);
function fileOps(files: FileMap) {
  return Object.entries(files).map(([path, c]) => ({ op: 'write' as const, path, sha256: sha256(c), bytes: byteLen(c), ...(typeof c === 'string' ? {} : { binary: true }) }));
}

/** Recursos do pack: JSON (texto) + NBTs autorizados (bytes intactos), ordenados por caminho. */
export function packFiles(p: Project, binaries: Binaries = {}): FileMap {
  const binary = binaryResources(p, binaries);
  return sortKeys<string | Uint8Array>({ ...buildResources(p), ...binary.files });
}

/** Minecraft Export: datapack (e resourcepack se houver JSON de assets) prontos para uso. */
export function minecraftExport(p: Project, binaries: Binaries = {}): FileMap {
  const res = packFiles(p, binaries);
  const files: FileMap = {};
  const data = Object.entries(res).filter(([k]) => k.startsWith('data/'));
  const assets = Object.entries(res).filter(([k]) => k.startsWith('assets/'));
  const desc = `${p.meta.name} — gerado por WorldForge Studio`;
  files['datapack/pack.mcmeta'] = stringifyResource({ pack: { pack_format: TARGET.packFormat, description: desc } });
  for (const [k, v] of data) files[`datapack/${k}`] = v;
  if (assets.length) {
    files['resourcepack/pack.mcmeta'] = stringifyResource({ pack: { pack_format: 34, description: desc } });
    for (const [k, v] of assets) files[`resourcepack/${k}`] = v;
  }
  files['manifest.json'] = stringifyResource({
    kind: 'worldforge-minecraft-export', formatVersion: 1, generator: GENERATOR, target: TARGET,
    project: { id: p.meta.id, namespace: p.meta.namespace, revision: p.meta.revision, sha256: sha256(serializeProject(p)) },
    files: Object.entries(files).map(([path, c]) => ({ path, sha256: sha256(c) })),
  });
  return files;
}

/** Full Project: projeto editável + binários do próprio usuário (nunca vanilla nem de JARs de terceiros). */
export function fullProjectExport(p: Project, binaries: Record<string, Uint8Array>): FileMap {
  const files: FileMap = { [PROJECT_FILE]: serializeProject(p) };
  for (const a of p.assets) if (a.stored && EXPORTABLE_ORIGINS.has(a.origin) && binaries[a.path] && sha256(binaries[a.path]) === a.sha256) files[`assets/${a.path}`] = binaries[a.path];
  return files;
}

const CONSTRAINTS = [
  'Aplicar os arquivos de files/ exatamente como estão; não reconstruir o worldgen a partir de descrições.',
  'Não alterar ResourceLocations existentes sem atualizar todas as referências.',
  'Minecraft 1.21.1 não recarrega registries de worldgen em tempo real: reiniciar o mundo/servidor após aplicar.',
  'Não regenerar chunks existentes nem alterar saves reais; testar num mundo novo com prefixo "wf-".',
  'A seed de 1.21.1 é a do mundo; a seed do projeto é a seed recomendada para o mundo de teste.',
  'Não gerar Java para itens de "unsupported" sem pedido explícito.',
];

function unsupported(p: Project): string[] {
  return [
    'Seed própria por dimensão (1.21.1 usa a seed do mundo).',
    'Hot reload de registries e regeneração segura de chunks existentes.',
    'Chunk generators e density functions customizados em Java (JSON nativo é preservado e editável; tipos Java novos não).',
    ...(oresOf(p).some((o) => o.enabled && o.biomes.length) ? ['Minérios em biomas externos usam biome modifiers NeoForge (alcance global); exigem NeoForge e valem em todas as dimensões que usam esses biomas.'] : []),
    ...(structureSetPlans(p).some((x) => x.global) ? ['structure_sets com biomas externos ou structures reutilizadas têm alcance global (todas as dimensões cujos biomas aceitem a estrutura).'] : []),
    ...(structuresOf(p).length ? ['Estruturas: peça única (jigsaw size 1) ou composição Assembly montada pelo Jigsaw nativo (pools, pesos, fallback, profundidade, max_distance). Quantidade de peças, caminhos e terminações NÃO são garantidos; processors e edição bloco a bloco não suportados.'] : []),
    ...(vegetationOf(p).some((v) => v.enabled && v.biomes.length) ? ['Vegetação em biomas externos usa biome modifiers NeoForge (alcance global). Trunk/foliage placers com campos extras (bending, cherry, upwards_branching, random_spread) e tree decorators não são editáveis.'] : []),
    ...(spawnRulesOf(p).some((r) => r.enabled && r.biomes.length) ? ['Spawns em biomas externos usam add_spawns/remove_spawns (alcance global; categoria = a natural da entidade); entidades sem spawn placement compatível podem não aparecer; condições de spawn em Java não suportadas.'] : []),
    'Editores Atmosphere e Events ainda não disponíveis (biomas vanilla mantêm suas features).',
    ...calamidadeRequirements(p.modules.calamidade).unsupported,
  ];
}

const modded = (p: Project) => moddedRefs(p).map(({ id, kind, mod, ownership }) => ({ id, kind, mod, ...(ownership ? {ownership} : {}) }));
const MODDED_CONSTRAINT = 'IDs de outros mods (ids.modded/moddedRefs) exigem os mods de dependencies instalados; assets desses mods não são incluídos nem devem ser copiados.';

function idsOf(p: Project) {
  const blocks = new Set<string>(), biomes = new Set<string>();
  for (const d of p.dimensions) { const r = dimensionReferencedIds(d); r.blocks.forEach((b) => blocks.add(b)); r.biomes.forEach((b) => biomes.add(b)); }
  for (const o of oresOf(p)) if (o.enabled) { const r = oreReferencedIds(o); r.blocks.forEach((b) => blocks.add(b)); r.biomes.forEach((b) => biomes.add(b)); }
  for (const v of vegetationOf(p)) if (v.enabled) { const r = vegetationReferencedIds(v); r.blocks.forEach((b) => blocks.add(b)); r.biomes.forEach((b) => biomes.add(b)); }
  return {
    dimensions: p.dimensions.map((d) => d.id),
    dimensionTypes: p.dimensions.filter(isTerrainDimension).map((d) => d.id),
    noiseSettings: p.dimensions.filter(isTerrainDimension).map((d) => d.id),
    noises: p.dimensions.flatMap(dimensionNoiseIds),
    ...(oresOf(p).some((o) => o.enabled) ? { ores: orePlans(p, new Set(Object.keys(buildResources(p)))).map((x) => ({ id: x.ore.id, feature: x.feature, ...(x.ore.reuse ? { reused: true } : {}), biomes: x.local, ...(x.global.length ? { globalBiomes: x.global } : {}) })) } : {}),
    ...(vegetationOf(p).some((v) => v.enabled) ? { vegetation: vegetationPlans(p, new Set(Object.keys(buildResources(p)))).map((x) => ({ id: x.veg.id, kind: x.veg.kind, feature: x.feature, biomes: x.local, ...(x.global.length ? { globalBiomes: x.global } : {}) })) } : {}),
    ...(spawnRulesOf(p).some((r) => r.enabled) ? { mobSpawns: spawnPlans(p, new Set(Object.keys(buildResources(p)))).map((x) => ({ id: x.rule.id, mode: x.rule.mode, entity: x.rule.entity, ...(x.rule.mode === 'add' ? { category: x.rule.category, weight: x.rule.weight } : {}), biomes: x.local, ...(x.global.length ? { globalBiomes: x.global } : {}) })) } : {}),
    ...(structuresOf(p).some((s) => s.enabled) ? structureIdsForAi(p) : {}),
    ...(p.dimensions.some((d) => !isTerrainDimension(d)) ? { importedDimensions: p.dimensions.filter((d) => !isTerrainDimension(d)).map((d) => d.id) } : {}),
    blocksUsed: [...blocks].sort(),
    biomesUsed: [...biomes].sort(),
    ...(modded(p).length ? { modded: modded(p) } : {}),
  };
}

function validationSteps(p: Project): string[] {
  const d = p.dimensions[0];
  const seed = d ? dimensionSeed(d) : '0';
  return [
    `Copiar datapack para saves/wf-${p.meta.namespace}/datapacks/${p.meta.namespace}/ (ou src/main/resources/ do mod) e criar mundo NOVO "wf-${p.meta.namespace}" com seed ${seed}.`,
    'Conferir o log: nenhuma linha "Failed to parse" / "Errors in registry" para os arquivos aplicados.',
    ...(d ? [`No jogo: /execute in ${d.id} run tp @s 0 ${isTerrainDimension(d) ? Math.max(d.preset.params.seaLevel, d.preset.type === 'worldforge:floating_islands' ? d.preset.params.floatingAltitude : 0) + 40 : 120} 0`] : []),
    'Com o WorldForge Bridge: Comparar amostra nativa × preview aproximado no editor.',
  ];
}

function applyMd(title: string, m: { operations: { op: string; path: string }[]; destinations: Record<string, string>; constraints: string[]; validation: string[]; unsupported: string[] }, extra: string[] = []): string {
  const lines = [
    `# AI_APPLY — ${title}`,
    '',
    `Alvo: Minecraft ${TARGET.minecraft} · NeoForge ${TARGET.loaderRange} · Java ${TARGET.java}. Detalhes em manifest.json.`,
    '',
    '## Aplicar',
    `- Mod: copiar files/<caminho> para ${m.destinations.mod}<caminho>. Datapack: para ${m.destinations.datapack}<caminho>.`,
    ...m.operations.map((o) => `- ${o.op.toUpperCase()} \`${o.path}\``),
    ...extra,
    '',
    '## Restrições',
    ...m.constraints.map((c) => `- ${c}`),
    '',
    '## Validar',
    ...m.validation.map((c) => `- ${c}`),
    '',
    '## Não suportado / exige Java',
    ...m.unsupported.map((c) => `- ${c}`),
    '',
  ];
  return lines.join('\n');
}

/** AI Context: pacote compacto e aplicável — manifest.json, AI_APPLY.md e os recursos gerados (NBTs como arquivos, nunca texto). */
export function aiContextExport(p: Project, binaries: Binaries = {}): FileMap {
  requireBinaries(p, binaries);
  const res = packFiles(p, binaries);
  const operations = fileOps(res);
  const manifest = {
    kind: 'worldforge-ai-context', formatVersion: 1, generator: GENERATOR, target: TARGET,
    project: { id: p.meta.id, name: p.meta.name, namespace: p.meta.namespace, goal: p.meta.goal, revision: p.meta.revision, sha256: sha256(serializeProject(p)) },
    ids: idsOf(p),
    dependencies: effectiveDependencies(p),
    destinations: destinations(p),
    parameters: Object.fromEntries(p.dimensions.map((d) => [d.id, isTerrainDimension(d) ? { preset: d.preset.type, version: d.preset.version, ...d.preset.params } : { ...d.preset }])),
    operations,
    filesToChange: operations.map((o) => o.path),
    constraints: moddedRefs(p).length ? [...CONSTRAINTS, MODDED_CONSTRAINT] : CONSTRAINTS,
    validation: validationSteps(p),
    unsupported: unsupported(p),
  };
  const files: FileMap = { 'manifest.json': stringifyResource(manifest), 'AI_APPLY.md': applyMd(`${p.meta.name} (contexto completo)`, manifest, p.meta.goal ? ['', `Objetivo: ${p.meta.goal}`] : []) };
  for (const [k, v] of Object.entries(res)) files[`files/${k}`] = v;
  return files;
}

export interface DeltaResult { files: FileMap; changes: ValueChange[]; operations: { op: 'add' | 'modify' | 'remove'; path: string; baseSha256?: string; sha256?: string }[] }

/** Delta: só o que mudou entre dois estados (parâmetros e arquivos), com hashes da base e manifesto de aplicação. */
function requireBinaries(p: Project, binaries: Binaries) {
  const missing = binaryResources(p, binaries).missing;
  if (missing.length) throw new Error('NBT ausente, divergente ou acima do limite: ' + missing.join(', '));
}

export function deltaExport(base: Project, current: Project, binaries: Binaries = {}, baseBinaries: Binaries = binaries): DeltaResult {
  requireBinaries(current, binaries);
  // Base: hashes dos NBTs pelos metadados (bytes antigos não são necessários); atual: bytes verificados.
  const ha: Record<string, string> = Object.fromEntries(Object.entries(buildResources(base)).map(([k, v]) => [k, sha256(v)]));
  for (const a of authorizedTemplatesMeta(base)) ha[a.path] = a.sha256;
  const baseBinary = binaryResources(base, baseBinaries);
  if (baseBinary.missing.some((p) => p.includes('/wf_variant/'))) throw new Error('NBT original da variante da base Delta indisponível: preserve a base com seus binários ou gere AI Context completo');
  for (const [k, v] of Object.entries(baseBinary.files)) ha[k] ??= sha256(v); // variantes jigsaw: derivadas dos bytes originais
  const rb = packFiles(current, binaries);
  const hb: Record<string, string> = Object.fromEntries(Object.entries(rb).map(([k, v]) => [k, sha256(v)]));
  for (const a of authorizedTemplatesMeta(current)) if (!(a.path in hb)) hb[a.path] = a.sha256; // bytes indisponíveis: não remover por engano
  const operations: DeltaResult['operations'] = [];
  for (const path of [...new Set([...Object.keys(ha), ...Object.keys(hb)])].sort()) {
    if (!(path in hb)) operations.push({ op: 'remove', path, baseSha256: ha[path] });
    else if (!(path in ha)) operations.push({ op: 'add', path, sha256: hb[path] });
    else if (ha[path] !== hb[path]) operations.push({ op: 'modify', path, baseSha256: ha[path], sha256: hb[path] });
  }
  const strip = (p: Project) => ({ ...p, meta: { ...p.meta, revision: 0 } });
  const changes = diffValues(strip(base), strip(current));
  const manifest = {
    kind: 'worldforge-delta', formatVersion: 1, generator: GENERATOR, target: TARGET,
    base: { revision: base.meta.revision, sha256: sha256(serializeProject(base)) },
    current: { revision: current.meta.revision, sha256: sha256(serializeProject(current)) },
    namespace: current.meta.namespace,
    destinations: destinations(current),
    changes,
    operations,
    unchangedFiles: Object.keys(hb).filter((k) => ha[k] === hb[k]).length,
    dependencies: effectiveDependencies(current),
    ...(modded(current).length ? { moddedRefs: modded(current) } : {}),
    constraints: [...CONSTRAINTS, ...(modded(current).length ? [MODDED_CONSTRAINT] : []), 'Antes de MODIFY/REMOVE, conferir que o sha256 do arquivo de destino é baseSha256; se diferir, parar e relatar.'],
    validation: validationSteps(current),
    unsupported: unsupported(current),
  };
  const files: FileMap = {
    'manifest.json': stringifyResource(manifest),
    'AI_APPLY.md': applyMd(`delta r${base.meta.revision} → r${current.meta.revision}`, manifest, [
      '', 'Parâmetros alterados:', ...changes.slice(0, 50).map((c) => `- ${c.op} \`${c.path}\`: ${JSON.stringify(c.before ?? null)} → ${JSON.stringify(c.after ?? null)}`.slice(0, 300)),
      ...(changes.length > 50 ? [`- … +${changes.length - 50} (ver manifest.json)`] : []),
      ...(operations.length === 0 ? ['', 'Nenhum arquivo Minecraft mudou.'] : []),
    ]),
  };
  for (const o of operations) if (o.op !== 'remove' && o.path in rb) files[`files/${o.path}`] = rb[o.path];
  return { files, changes, operations };
}

/** Arquivos do datapack como o Bridge recebe em /v1/apply (caminhos relativos à raiz do datapack). */
export function previewDatapackFiles(p: Project, binaries: Binaries = {}): FileMap {
  const files: FileMap = {};
  for (const [k, v] of Object.entries(minecraftExport(p, binaries))) if (k.startsWith('datapack/')) files[k.slice('datapack/'.length)] = v;
  return files;
}

/**
 * Sufixo do mundo descartável que o Bridge cria para este datapack + seed ("<ns>-<hash8>"), espelhando
 * ClientWorlds.hash: sha256(seed, (caminho \0 conteúdo \0)* em ordem). Mesmo sufixo = Minecraft roda estes parâmetros.
 */
export function previewWorldKey(p: Project, dimensionId: string, binaries: Binaries = {}): string | null {
  const d = p.dimensions.find((x) => x.id === dimensionId);
  if (!d) return null;
  let seed: string;
  try { seed = BigInt(dimensionSeed(d)).toString(); } catch { return null; }
  return `${p.meta.namespace.replace(/\./g, '_')}-${datapackHash(previewDatapackFiles(p, binaries), seed).slice(0, 8)}`;
}

/** = ClientWorlds.hash: sha256(seed, (caminho \0 bytes \0)* em ordem de caminho); texto em UTF-8, binários intactos. */
export function datapackHash(files: FileMap, seed: string): string {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [enc.encode(seed)];
  for (const k of Object.keys(files).sort()) { const v = files[k]; parts.push(enc.encode(k), new Uint8Array([0]), typeof v === 'string' ? enc.encode(v) : v, new Uint8Array([0])); }
  const all = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) { all.set(x, o); o += x.length; }
  return sha256(all);
}
