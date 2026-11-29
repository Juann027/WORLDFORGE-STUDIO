import { generateStructure, generateStructureSet, setEntryRL, structureRL, templateIdOfPath, templatePath, validateStructureDef, validateStructureSet, type StructureDef, type StructureSetDef, type StructuresModule } from '@worldforge/worldgen';
import { biomeIdOfPath } from './biomes';
import { EXPORTABLE_ORIGINS } from './importers';
import { sha256 } from './sha256';
import type { AssetEntry, Issue, Project } from './schema';

export const structuresOf = (p: Project): StructureDef[] => ((p.modules.structures as StructuresModule | undefined)?.structures ?? []);
export const structureSetsOf = (p: Project): StructureSetDef[] => ((p.modules.structures as StructuresModule | undefined)?.sets ?? []);
export const withStructures = (p: Project, m: Partial<Pick<StructuresModule, 'structures' | 'sets'>>): Project => ({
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
  for (const s of structuresOf(p)) if (s.enabled && !s.reuse) { const a = projectTemplateAsset(p, s.template); if (a) out.set(a.path, a); }
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Binários do pack (caminho relativo à raiz do pack → bytes intactos). Bytes ausentes ou com sha256 divergente ficam de fora. */
export function binaryResources(p: Project, binaries: Readonly<Record<string, Uint8Array>>): { files: Record<string, Uint8Array>; missing: string[] } {
  const files: Record<string, Uint8Array> = {}, missing: string[] = [];
  let total = 0;
  for (const a of authorizedTemplates(p)) {
    const b = binaries[a.path];
    if (!b || sha256(b) !== a.sha256 || total + b.length > MAX_BINARY_TOTAL) { missing.push(a.path); continue; }
    files[a.path] = b; total += b.length;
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
    if (!s.reuse) {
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
    structures: structuresOf(p).filter((s) => s.enabled).map((s) => ({ id: structureRL(ns, s), ...(s.reuse ? { reused: true } : { template: s.template, biomes: s.biomes }) })),
    structureSets: structureSetPlans(p).map((pl) => ({ id: `${ns}:${pl.set.id}`, structures: pl.structures, ...(pl.global ? { global: true } : {}) })),
  };
};
