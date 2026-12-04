import { generateOreFeatures, injectOreFeature, oreFeatureId, validateOre, type OreDef, type OresModule } from '@worldforge/worldgen';
import { biomeIdOfPath, biomePath } from './biomes';
import type { Issue, Project } from './schema';

export const oresOf = (p: Project): OreDef[] => ((p.modules.ores as OresModule | undefined)?.ores ?? []);

export interface OrePlan {
  ore: OreDef;
  feature: string;
  /** Biomas do projeto (JSON exportado): feature injetada direto em UNDERGROUND_ORES. */
  local: string[];
  /** Biomas externos (vanilla/mod): biome modifier NeoForge — alcance GLOBAL (todas as dimensões que usam o bioma). */
  global: string[];
}

/** Para cada minério ativo, separa biomas locais (exportados pelo projeto) e externos (modifier global). */
export function orePlans(p: Project, exported: ReadonlySet<string>): OrePlan[] {
  const ns = p.meta.namespace;
  return oresOf(p).filter((o) => o.enabled).map((o) => {
    const local = o.biomes.filter((b) => exported.has(biomePath(b)));
    return { ore: o, feature: oreFeatureId(ns, o), local, global: o.biomes.filter((b) => !local.includes(b)) };
  });
}

/**
 * Acrescenta ao mapa de recursos (antes da serialização) as features dos minérios, a injeção nos biomas do projeto e os
 * biome modifiers NeoForge para biomas externos. Não altera `project.resources`.
 */
export function applyOres(p: Project, out: Record<string, unknown>): void {
  const ns = p.meta.namespace;
  const plans = orePlans(p, new Set(Object.keys(out)));
  for (const pl of plans) {
    Object.assign(out, generateOreFeatures(ns, pl.ore));
    const viaModifier = [...pl.global];
    for (const b of pl.local) {
      const path = biomePath(b);
      const next = injectOreFeature(out[path], pl.feature);
      if (next === null) viaModifier.push(b); else out[path] = next;
    }
    if (viaModifier.length) out[`data/${ns}/neoforge/biome_modifier/ore_${pl.ore.id}.json`] = { type: 'neoforge:add_features', biomes: viaModifier, features: pl.feature, step: 'underground_ores' };
  }
}

export function validateOres(p: Project): Issue[] {
  const out: Issue[] = [];
  const ores = oresOf(p);
  const ids = new Set<string>();
  const dims = p.dimensions.map((d) => (d.preset as { params?: { minY: number; height: number } }).params).filter(Boolean) as { minY: number; height: number }[];
  const minY = dims.length ? Math.min(...dims.map((d) => d.minY)) : -64, maxY = dims.length ? Math.max(...dims.map((d) => d.minY + d.height - 1)) : 319;
  ores.forEach((o, i) => {
    const base = `modules.ores.ores[${i}]`;
    if (ids.has(o.id)) out.push({ level: 'error', path: `${base}.id`, message: `ID repetido: ${o.id}` });
    ids.add(o.id);
    for (const is of validateOre(o, minY, maxY)) out.push({ level: is.field === 'maxY' ? 'warning' : 'error', path: `${base}.${is.field}`, message: is.message });
    if (o.enabled && !o.biomes.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${o.name}: sem biomas — não será gerado.` });
    const own = new Set(Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean));
    const ext = o.biomes.filter((b) => !own.has(b));
    if (o.enabled && ext.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${o.name}: alcance GLOBAL em ${ext.join(', ')} (biome modifier NeoForge: vale em todas as dimensões que usam esses biomas). Alternativa: biomas exclusivos do projeto.` });
  });
  return out;
}

/** Atualiza um campo de minério a partir da paleta: "ore:<id>:target:<j>" | "ore:<id>:state:<j>" | "ore:<id>:biome" | "ore:<id>:reuse". */
export function setOreField(p: Project, field: string, value: string): Project {
  const [, oid, key, j] = field.split(':');
  const ores = oresOf(p).map((o) => {
    if (o.id !== oid) return o;
    if (key === 'biome') return o.biomes.includes(value) ? o : { ...o, biomes: [...o.biomes, value] };
    if (key === 'reuse') return { ...o, reuse: value };
    if (key === 'target' || key === 'state') return { ...o, targets: o.targets.map((t, k) => (k === Number(j) ? { ...t, [key]: value } : t)) };
    return o;
  });
  return { ...p, modules: { ...p.modules, ores: { ...(p.modules.ores as object), ores } } };
}
