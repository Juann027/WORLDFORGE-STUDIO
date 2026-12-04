import { ASSEMBLY_DEFAULTS, EMPTY, JIGSAW_MAX_DEPTH, JIGSAW_MAX_DISTANCE, POOL_WEIGHT_MAX, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, TERRAIN_ADAPTATION_PADDING, analyzeConnections, applyConnectors, assemblyPreset, defaultSalt, findPool, generatePools, gunzipBytes, gzipStored, newStructureId, pieceLocation, poolRL, readJigsaws, validateConnector, variantTemplate, type AssemblyPresetKind, type PieceDef, type PoolDef, type ResolvedPiece, type StructureStep, type TerrainAdaptation, generateStructure, generateStructureSet, setEntryRL, structureRL, templateIdOfPath, templatePath, validateStructureDef, validateStructureSet, type StructureDef, type StructureSetDef, type StructuresModule } from '@worldforge/worldgen';
import { biomeIdOfPath } from './biomes';
import { EXPORTABLE_ORIGINS, importEntries } from './importers';
import { sha256 } from './sha256';
import type { AssetEntry, Issue, Project } from './schema';

export const structuresOf = (p: Project): StructureDef[] => ((p.modules.structures as StructuresModule | undefined)?.structures ?? []);
export const structureSetsOf = (p: Project): StructureSetDef[] => ((p.modules.structures as StructuresModule | undefined)?.sets ?? []);
export const piecesOf = (p: Project): PieceDef[] => ((p.modules.structures as StructuresModule | undefined)?.pieces ?? []);
export const poolsOf = (p: Project): PoolDef[] => ((p.modules.structures as StructuresModule | undefined)?.pools ?? []);
export const withStructures = (p: Project, m: Partial<Pick<StructuresModule, 'structures' | 'sets' | 'pieces' | 'pools'>>): Project => ({
  ...p, modules: { ...p.modules, structures: { structures: structuresOf(p), sets: structureSetsOf(p), ...(p.modules.structures as object ?? {}), ...m } },
});

/** Limite de um NBT de estrutura guardado/exportado (bytes comprimidos). Espelhado no Bridge. */
export const MAX_STRUCTURE_NBT = 1024 * 1024;
export const MAX_BINARY_TOTAL = 3 * 1024 * 1024;

/** NBT importado pelo próprio usuário (exportável), por template. Assets de JAR/vanilla nunca contam. */
export function projectTemplateAsset(p: Project, template: string): AssetEntry | undefined {
  const path = templatePath(template);
  return p.assets.find((a) => a.path === path && a.kind === 'nbt' && a.stored && EXPORTABLE_ORIGINS.has(a.origin) && a.size <= MAX_STRUCTURE_NBT);
}

/** Templates autorizados para export: referenciados por estrutura ATIVA, do usuário, armazenados. Só metadados. */
export function authorizedTemplates(p: Project): AssetEntry[] {
  const out = new Map<string, AssetEntry>();
  for (const s of structuresOf(p)) if (s.enabled && !s.reuse && !s.assembly) { const a = projectTemplateAsset(p, s.template); if (a) out.set(a.path, a); }
  const reach = assemblyReach(p);
  for (const pc of piecesOf(p)) if (reach.pieces.has(pc.id) && !pc.connectors) { const a = projectTemplateAsset(p, pc.template); if (a) out.set(a.path, a); }
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Binários do pack (caminho relativo à raiz do pack → bytes intactos). Bytes ausentes ou com sha256 divergente ficam de fora. */
export function binaryResources(p: Project, binaries: Readonly<Record<string, Uint8Array>>): { files: Record<string, Uint8Array>; missing: string[] } {
  const files: Record<string, Uint8Array> = {}, missing: string[] = [];
  let total = 0;
  for (const a of authorizedTemplates(p)) {
    const b = binaries[a.path];
    if (!b || b.length > MAX_STRUCTURE_NBT || sha256(b) !== a.sha256 || total + b.length > MAX_BINARY_TOTAL) { missing.push(a.path); continue; }
    files[a.path] = b; total += b.length;
  }
  // Variantes com conectores editados: derivadas deterministicamente dos bytes originais (sha256 conferido); original intacto.
  const reach = assemblyReach(p), ns = p.meta.namespace;
  for (const pc of piecesOf(p)) {
    if (!reach.pieces.has(pc.id) || !pc.connectors) continue;
    const path = templatePath(variantTemplate(ns, pc.id)), a = projectTemplateAsset(p, pc.template), b = a && binaries[a.path];
    if (!a || !b || sha256(b) !== a.sha256) { missing.push(path); continue; }
    try {
      const v = gzipStored(applyConnectors(gunzipBytes(b), pc.connectors, ns));
      if (v.length > MAX_STRUCTURE_NBT || total + v.length > MAX_BINARY_TOTAL) { missing.push(path); continue; }
      files[path] = v; total += v.length;
    } catch { missing.push(path); }
  }
  return { files, missing };
}

export interface SetPlan { set: StructureSetDef; structures: string[]; global: boolean; globalReasons: string[] }

/** Alcance: estrutura em bioma externo ou structure reutilizada gera em QUALQUER dimensão que use esses biomas. */
export function structureSetPlans(p: Project): SetPlan[] {
  const ns = p.meta.namespace, defs = structuresOf(p);
  const own = new Set(Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean) as string[]);
  return structureSetsOf(p).filter((t) => t.enabled).map((t) => {
    const reasons: string[] = [];
    for (const e of t.structures) {
      const d = defs.find((s) => s.id === e.structure);
      if (!d) reasons.push(`${e.structure} (structure existente: biomas próprios)`);
      else if (d.reuse) reasons.push(`${d.reuse} (structure reutilizada: biomas próprios)`);
      else { const ext = d.biomes.filter((b) => !own.has(b)); if (ext.length) reasons.push(`${d.id} em ${ext.join(', ')}`); }
    }
    return { set: t, structures: t.structures.map((e) => setEntryRL(ns, defs, e.structure)), global: reasons.length > 0, globalReasons: reasons };
  });
}

/** Acrescenta template_pool/structure (estruturas ativas) e structure_set (conjuntos ativos) ao mapa de recursos. */
export function applyStructures(p: Project, out: Record<string, unknown>): void {
  const ns = p.meta.namespace, defs = structuresOf(p);
  for (const s of defs) if (s.enabled) Object.assign(out, generateStructure(ns, s));
  const reach = assemblyReach(p);
  Object.assign(out, generatePools(ns, piecesOf(p), poolsOf(p).filter((x) => reach.pools.has(x.id))));
  for (const t of structureSetsOf(p)) if (t.enabled) {
    const live = { ...t, structures: t.structures.filter((e) => { const d = defs.find((s) => s.id === e.structure); return !d || d.enabled; }) };
    if (live.structures.length) Object.assign(out, generateStructureSet(ns, defs, live));
  }
}

export function validateStructures(p: Project): Issue[] {
  const out: Issue[] = [];
  const defs = structuresOf(p), sets = structureSetsOf(p), ns = p.meta.namespace;
  const used = new Set(sets.filter((t) => t.enabled).flatMap((t) => t.structures.map((e) => e.structure)));
  const ids = new Set<string>();
  defs.forEach((s, i) => {
    const base = `modules.structures.structures[${i}]`;
    if (ids.has(s.id)) out.push({ level: 'error', path: `${base}.id`, message: `ID repetido: ${s.id}` });
    ids.add(s.id);
    for (const is of validateStructureDef(s)) out.push({ level: 'error', path: `${base}.${is.field}`, message: is.message });
    if (!s.enabled) return;
    if (s.assembly) {
      for (const m of validateAssemblyDef(p, s.assembly, s.terrainAdaptation)) out.push({ level: 'error', path: `${base}.assembly`, message: `${s.name}: ${m}` });
      if (!s.biomes.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${s.name}: sem biomas — nunca será gerada.` });
    } else if (!s.reuse) {
      const tns = s.template.split(':')[0];
      const asset = p.assets.find((a) => a.path === templatePath(s.template));
      if (tns === ns && !projectTemplateAsset(p, s.template)) out.push({ level: 'error', path: `${base}.template`, message: `${s.name}: NBT ${templatePath(s.template)} não importado (ou acima de ${MAX_STRUCTURE_NBT / 1024} KiB).` });
      else if (asset && !EXPORTABLE_ORIGINS.has(asset.origin)) out.push({ level: 'warning', path: `${base}.template`, message: `${s.name}: template de terceiros (${asset.source}) — referenciado, nunca redistribuído; exige o mod instalado.` });
      if (!s.biomes.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${s.name}: sem biomas — nunca será gerada.` });
    }
    if (!used.has(s.id)) out.push({ level: 'warning', path: `${base}`, message: `${s.name}: fora de qualquer conjunto ativo — não será posicionada.` });
  });
  const sids = new Set<string>();
  sets.forEach((t, i) => {
    const base = `modules.structures.sets[${i}]`;
    if (sids.has(t.id)) out.push({ level: 'error', path: `${base}.id`, message: `ID repetido: ${t.id}` });
    sids.add(t.id);
    for (const is of validateStructureSet(t)) out.push({ level: 'error', path: `${base}.${is.field}`, message: is.message });
    t.structures.forEach((e, j) => { if (!e.structure.includes(':') && !defs.some((s) => s.id === e.structure)) out.push({ level: 'error', path: `${base}.structures[${j}]`, message: `Estrutura inexistente: ${e.structure}` }); });
  });
  out.push(...validateAssemblies(p));
  for (const pl of structureSetPlans(p)) if (pl.global) out.push({ level: 'warning', path: 'modules.structures', message: `${pl.set.name}: alcance GLOBAL — structure_set vale em todas as dimensões cujos biomas aceitem: ${pl.globalReasons.join('; ')}. Use biomas exclusivos do projeto para restringir.` });
  return out;
}

export function structureTemplateOptions(p: Project): { id: string; asset: AssetEntry }[] {
  return p.assets.filter((a) => a.kind === 'nbt').flatMap((a) => { const id = templateIdOfPath(a.path); return id ? [{ id, asset: a }] : []; });
}

/** Paleta: "structure:<id>:biome" | "structure:<id>:reuse" | "structure:<id>:template" | "set:<id>:add". */
export function setStructureField(p: Project, field: string, value: string): Project {
  const [kind, oid, key] = field.split(':');
  if (kind === 'set') return withStructures(p, { sets: structureSetsOf(p).map((t) => (t.id === oid && key === 'add' && !t.structures.some((e) => e.structure === value) ? { ...t, structures: [...t.structures, { structure: value, weight: 1 }] } : t)) });
  return withStructures(p, { structures: structuresOf(p).map((s) => {
    if (s.id !== oid) return s;
    if (key === 'biome') return s.biomes.includes(value) ? s : { ...s, biomes: [...s.biomes, value] };
    if (key === 'reuse') return { ...s, reuse: value };
    if (key === 'template') return { ...s, template: value };
    return s;
  }) });
}

export const structureIdsForAi = (p: Project) => {
  const ns = p.meta.namespace;
  return {
    structures: structuresOf(p).filter((s) => s.enabled).map((s) => ({ id: structureRL(ns, s), ...(s.reuse ? { reused: true } : s.assembly ? { assembly: { startPool: poolRL(ns, s.assembly.startPool), size: s.assembly.size, maxDistance: s.assembly.maxDistance }, biomes: s.biomes } : { template: s.template, biomes: s.biomes }) })),
    ...(piecesOf(p).length || poolsOf(p).length ? assemblyForAi(p) : {}),
    structureSets: structureSetPlans(p).map((pl) => ({ id: `${ns}:${pl.set.id}`, structures: pl.structures, ...(pl.global ? { global: true } : {}) })),
  };
};

// ── Structure Assembly (0.8.1) ──

/** Conectores originais do NBT (resumo da importação). */
export const originalConnectors = (p: Project, pc: PieceDef) => projectTemplateAsset(p, pc.template)?.structure?.jigsaws ?? p.assets.find((a) => a.path === templatePath(pc.template))?.structure?.jigsaws;
export function resolvePieces(p: Project): ResolvedPiece[] {
  return piecesOf(p).map((pc) => {
    const sum = p.assets.find((a) => a.kind === 'nbt' && a.path === templatePath(pc.template))?.structure;
    return { id: pc.id, name: pc.name, role: pc.role, size: sum?.size ?? pc.size, connectors: pc.connectors ?? sum?.jigsaws ?? [] };
  });
}

/** Pools e peças alcançáveis a partir das composições ATIVAS (start_pool → elementos → pools dos conectores → fallbacks). */
export function assemblyReach(p: Project): { pools: Set<string>; pieces: Set<string> } {
  const ns = p.meta.namespace, pools = poolsOf(p), pieces = resolvePieces(p);
  const rp = new Set<string>(), rc = new Set<string>(), queue: string[] = [];
  const visit = (ref: string) => { const pl = findPool(ns, pools, ref); if (pl && !rp.has(pl.id)) { rp.add(pl.id); queue.push(pl.id); } };
  for (const s of structuresOf(p)) if (s.enabled && s.assembly) visit(s.assembly.startPool);
  while (queue.length) {
    const qid = queue.shift();
    const pl = pools.find((x) => x.id === qid)!;
    visit(pl.fallback);
    for (const e of pl.elements) {
      if (rc.has(e.piece)) continue;
      const pc = pieces.find((x) => x.id === e.piece);
      if (!pc) continue;
      rc.add(pc.id);
      for (const c of pc.connectors) visit(c.pool);
    }
  }
  return { pools: rp, pieces: rc };
}

export function validateAssemblyDef(p: Project, a: { startPool: string; size: number; maxDistance: number; startJigsawName?: string }, adaptation: string): string[] {
  const out: string[] = [], ns = p.meta.namespace;
  const start = findPool(ns, poolsOf(p), a.startPool);
  if (!start) out.push(`start pool "${a.startPool}" não existe no projeto.`);
  if (!Number.isInteger(a.size) || a.size < 1 || a.size > JIGSAW_MAX_DEPTH) out.push(`Profundidade (size) inteira 1..${JIGSAW_MAX_DEPTH}.`);
  const maxD = JIGSAW_MAX_DISTANCE - (adaptation === 'none' ? 0 : TERRAIN_ADAPTATION_PADDING);
  if (!Number.isInteger(a.maxDistance) || a.maxDistance < 1 || a.maxDistance > maxD) out.push(`max_distance_from_center inteiro 1..${maxD} (${adaptation === 'none' ? '128' : '128 − 12 de terrain_adaptation'}).`);
  if (a.startJigsawName && start && !resolvePieces(p).filter((x) => start.elements.some((e) => e.piece === x.id)).some((x) => x.connectors.some((c) => c.name === a.startJigsawName || c.name === `minecraft:${a.startJigsawName}`))) out.push(`start_jigsaw_name "${a.startJigsawName}" não existe nas peças do start pool.`);
  return out;
}

export function validateAssemblies(p: Project): Issue[] {
  const out: Issue[] = [], ns = p.meta.namespace;
  const pieces = piecesOf(p), pools = poolsOf(p), resolved = resolvePieces(p), reach = assemblyReach(p);
  const single = new Set(structuresOf(p).filter((s) => !s.reuse && !s.assembly).map((s) => `${ns}:${s.id}`));
  const ids = new Set<string>();
  pieces.forEach((pc, i) => {
    const base = `modules.structures.pieces[${i}]`, r = resolved[i];
    if (!/^[a-z0-9_]{1,48}$/.test(pc.id) || ids.has(pc.id)) out.push({ level: 'error', path: `${base}.id`, message: `Peça: ID inválido ou repetido "${pc.id}".` });
    ids.add(pc.id);
    if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(pc.template)) out.push({ level: 'error', path: `${base}.template`, message: `${pc.name}: template inválido "${pc.template}".` });
    const asset = p.assets.find((a) => a.path === templatePath(pc.template));
    if (pc.connectors) {
      if (!projectTemplateAsset(p, pc.template)) out.push({ level: 'error', path: `${base}.connectors`, message: `${pc.name}: conectores editados exigem NBT importado pelo usuário (${asset ? 'template de terceiros nunca é redistribuído' : 'template ausente'}).` });
      pc.connectors.forEach((c, j) => { for (const m of validateConnector(c, r.size)) out.push({ level: 'error', path: `${base}.connectors[${j}]`, message: `${pc.name} conector ${j + 1}: ${m}` }); });
    }
    if (!r.size && reach.pieces.has(pc.id)) out.push({ level: 'warning', path: base, message: `${pc.name}: tamanho desconhecido (template externo) — preview usa 1×1×1.` });
    if (pc.template.split(':')[0] === ns && !asset && reach.pieces.has(pc.id)) out.push({ level: 'error', path: `${base}.template`, message: `${pc.name}: NBT ${templatePath(pc.template)} não importado.` });
  });
  const pids = new Set<string>();
  pools.forEach((pl, i) => {
    const base = `modules.structures.pools[${i}]`, rl = poolRL(ns, pl.id);
    if (!(pl.id.includes(':') ? /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(pl.id) : /^[a-z0-9_./-]{1,96}$/.test(pl.id)) || pids.has(rl)) out.push({ level: 'error', path: `${base}.id`, message: `Pool: ID inválido ou repetido "${pl.id}".` });
    pids.add(rl);
    if (single.has(rl)) out.push({ level: 'error', path: `${base}.id`, message: `Pool ${rl} colide com o pool de peça única de uma estrutura.` });
    if (rl.startsWith('minecraft:')) out.push({ level: 'warning', path: `${base}.id`, message: `Pool ${rl} sobrescreve um pool vanilla.` });
    pl.elements.forEach((e, j) => {
      if (!Number.isInteger(e.weight) || e.weight < 1 || e.weight > POOL_WEIGHT_MAX) out.push({ level: 'error', path: `${base}.elements[${j}]`, message: `${pl.name}: peso inteiro 1..${POOL_WEIGHT_MAX}.` });
      if (e.piece !== EMPTY && !pieces.some((x) => x.id === e.piece)) out.push({ level: 'error', path: `${base}.elements[${j}]`, message: `${pl.name}: peça inexistente "${e.piece}".` });
    });
    if (pl.fallback && pl.fallback !== EMPTY && !findPool(ns, pools, pl.fallback) && pl.fallback.split(':')[0] === ns) out.push({ level: 'error', path: `${base}.fallback`, message: `${pl.name}: fallback inexistente "${pl.fallback}".` });
    if (!reach.pools.has(pl.id)) out.push({ level: 'warning', path: base, message: `${pl.name}: fora de composições ativas — não exportado.` });
    else if (!pl.elements.some((e) => e.piece !== EMPTY) && !findPool(ns, pools, pl.fallback)?.elements.length) out.push({ level: 'warning', path: base, message: `${pl.name}: pool sem saída (nenhuma peça nem fallback).` });
    else if ((!pl.fallback || pl.fallback === EMPTY) && pl.elements.some((e) => resolved.find((x) => x.id === e.piece)?.connectors.some((c) => c.pool && c.pool !== EMPTY))) out.push({ level: 'warning', path: base, message: `${pl.name}: sem fallback — na profundidade máxima os conectores destas peças ficam abertos (o final_state é colocado; nenhuma terminação).` });
  });
  for (const e of analyzeConnections(ns, resolved.filter((x) => reach.pieces.has(x.id)), pools)) {
    const pc = resolved.find((x) => x.id === e.piece)!, c = pc.connectors[e.index], i = pieces.findIndex((x) => x.id === e.piece);
    const where = `${pc.name} conector ${e.index + 1} (${c.orientation}, target ${c.target})`;
    if (e.status === 'incompatible') out.push({ level: 'warning', path: `modules.structures.pieces[${i}].connectors[${e.index}]`, message: `${where}: nenhuma peça de ${e.pool} tem conector name=${c.target} com orientação compatível — conexão incompatível.` });
    if (e.status === 'missing_pool') out.push({ level: 'error', path: `modules.structures.pieces[${i}].connectors[${e.index}]`, message: `${where}: pool ${e.pool} não existe no projeto.` });
    if (e.status === 'empty_pool') out.push({ level: 'warning', path: `modules.structures.pieces[${i}].connectors[${e.index}]`, message: `${where}: pool ${e.pool} sem saída.` });
  }
  return out;
}

export function assemblyForAi(p: Project) {
  const ns = p.meta.namespace, reach = assemblyReach(p), resolved = resolvePieces(p);
  return {
    pieces: piecesOf(p).filter((x) => reach.pieces.has(x.id)).map((pc) => ({ id: pc.id, role: pc.role, location: pieceLocation(ns, pc), ...(pc.connectors ? { variantOf: pc.template } : {}), size: resolved.find((x) => x.id === pc.id)?.size, connectors: resolved.find((x) => x.id === pc.id)!.connectors.map((c) => ({ pos: c.pos, orientation: c.orientation, name: c.name, target: c.target, pool: c.pool })) })),
    pools: poolsOf(p).filter((x) => reach.pools.has(x.id)).map((pl) => ({ id: poolRL(ns, pl.id), fallback: pl.fallback, elements: pl.elements.map((e) => ({ piece: e.piece, weight: e.weight, projection: e.projection })) })),
  };
}

/**
 * Auto-conexão (peças de agentes externos, ex. GPT Work): cria peça para cada NBT importado ainda sem peça e, para cada pool
 * local referenciado por conectores e inexistente, cria o pool com as peças que têm um conector cujo name = target que aponta para ele.
 */
export function autoAssemblePieces(p: Project): { project: Project; pieces: string[]; pools: string[] } {
  const ns = p.meta.namespace, pieces = [...piecesOf(p)], pools = [...poolsOf(p)];
  const addedPieces: string[] = [], addedPools: string[] = [];
  for (const a of p.assets) {
    const t = templateIdOfPath(a.path);
    if (a.kind !== 'nbt' || !t || !a.structure || t.includes(':wf_variant/') || pieces.some((x) => x.template === t)) continue;
    const j = a.structure.jigsaws ?? [];
    const id = newStructureId(pieces, t.split(':')[1].replace(/\//g, '_'));
    pieces.push({ id, name: t.split(':')[1], role: !j.length ? 'decor' : j.length === 1 ? 'end' : j.length === 2 ? 'corridor' : 'room', template: t });
    addedPieces.push(id);
  }
  const resolved = resolvePieces(withStructures(p, { pieces }));
  const refs = new Map<string, Set<string>>();
  for (const r of resolved) for (const c of r.connectors) if (c.pool && c.pool !== EMPTY) { const rl = poolRL(ns, c.pool); if (rl.split(':')[0] === ns && !findPool(ns, pools, rl)) (refs.get(rl) ?? refs.set(rl, new Set()).get(rl)!).add(c.target); }
  for (const [rl, targets] of refs) {
    const members = resolved.filter((r) => r.connectors.some((c) => [...targets].some((t) => (t.includes(':') ? t : `minecraft:${t}`) === (c.name.includes(':') ? c.name : `minecraft:${c.name}`))));
    pools.push({ id: rl.split(':')[1], name: rl.split(':')[1], elements: members.map((m) => ({ piece: m.id, weight: 1, projection: 'rigid' as const })), fallback: EMPTY });
    addedPools.push(rl);
  }
  return { project: withStructures(p, { pieces, pools }), pieces: addedPieces, pools: addedPools };
}

/** Preset (vila, dungeon, ruínas): NBTs placeholder importados como do usuário + peças, pools, composição e conjunto. */
export function applyAssemblyPreset(p: Project, kind: AssemblyPresetKind, biomes: string[] = []): { project: Project; binaries: Record<string, Uint8Array>; structureId: string } {
  const ns = p.meta.namespace, defs = structuresOf(p), sets = structureSetsOf(p);
  let prefix: string = kind, n = 2;
  while (poolsOf(p).some((x) => x.id.startsWith(`${prefix}/`)) || p.assets.some((a) => a.path.startsWith(`data/${ns}/structure/${prefix}/`))) prefix = `${kind}${n++}`;
  const pr = assemblyPreset(kind, ns, prefix);
  const imp = importEntries(p, Object.entries(pr.templates).map(([path, bytes]) => ({ path, bytes })), `preset:${kind}`, 'file');
  const id = newStructureId(defs, prefix);
  const def: StructureDef = { id, name: { village: 'Vila', dungeon: 'Dungeon modular', ruins: 'Complexo de ruínas' }[kind] + (prefix === kind ? '' : ` ${prefix}`), template: '', ...structuredClone(STRUCTURE_DEFAULTS),
    biomes, step: pr.placement.step as StructureStep, terrainAdaptation: pr.placement.terrainAdaptation as TerrainAdaptation, vertical: pr.placement.vertical, y: pr.placement.y, assembly: { ...ASSEMBLY_DEFAULTS, ...pr.assembly } };
  const setId = newStructureId(sets, `${id}_set`);
  const project = withStructures(imp.project, {
    pieces: [...piecesOf(p), ...pr.pieces], pools: [...poolsOf(p), ...pr.pools], structures: [...defs, def],
    sets: [...sets, { id: setId, name: def.name, structures: [{ structure: id, weight: 1 }], ...STRUCTURE_SET_DEFAULTS, spacing: 32, separation: 12, salt: defaultSalt(ns, id) }],
  });
  return { project, binaries: imp.binaries, structureId: id };
}

/** Reler conectores de um NBT guardado (projetos anteriores à 0.8.1 não têm `jigsaws` no resumo). */
export function refreshNbtJigsaws(p: Project, binaries: Readonly<Record<string, Uint8Array>>): Project {
  let changed = false;
  const assets = p.assets.map((a) => {
    if (a.kind !== 'nbt' || !a.structure || a.structure.jigsaws || !binaries[a.path]) return a;
    try { changed = true; return { ...a, structure: { ...a.structure, jigsaws: readJigsaws(gunzipBytes(binaries[a.path])) } }; } catch { return a; }
  });
  return changed ? { ...p, assets } : p;
}
