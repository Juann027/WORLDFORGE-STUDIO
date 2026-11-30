import { VEGETAL_DECORATION_STEP, generateVegetationFeatures, injectOreFeature, validateVegetation, vegFeatureId, type VegetationDef, type VegetationModule } from '@worldforge/worldgen';
import { biomeIdOfPath, biomePath } from './biomes';
import type { Issue, Project } from './schema';

export const vegetationOf = (p: Project): VegetationDef[] => ((p.modules.vegetation as VegetationModule | undefined)?.items ?? []);
export const withVegetation = (p: Project, items: VegetationDef[]): Project => ({ ...p, modules: { ...p.modules, vegetation: { ...((p.modules.vegetation as object) ?? {}), items } } });

export interface VegPlan { veg: VegetationDef; feature: string; local: string[]; global: string[] }

/** Biomas locais (JSON exportado: injeção direta em VEGETAL_DECORATION) × externos (biome modifier NeoForge, alcance global). */
export function vegetationPlans(p: Project, exported: ReadonlySet<string>): VegPlan[] {
  const ns = p.meta.namespace;
  return vegetationOf(p).filter((v) => v.enabled).map((v) => {
    const local = v.biomes.filter((b) => exported.has(biomePath(b)));
    return { veg: v, feature: vegFeatureId(ns, v), local, global: v.biomes.filter((b) => !local.includes(b)) };
  });
}

/** Features + injeção nos biomas do projeto (sem duplicar, preservando as existentes) + modifiers p/ externos. Não altera `resources`. */
export function applyVegetation(p: Project, out: Record<string, unknown>): void {
  const ns = p.meta.namespace;
  for (const pl of vegetationPlans(p, new Set(Object.keys(out)))) {
    Object.assign(out, generateVegetationFeatures(ns, pl.veg));
    const viaModifier = [...pl.global];
    for (const b of pl.local) {
      const path = biomePath(b);
      const next = injectOreFeature(out[path], pl.feature, VEGETAL_DECORATION_STEP);
      if (next === null) viaModifier.push(b); else out[path] = next;
    }
    if (viaModifier.length) out[`data/${ns}/neoforge/biome_modifier/veg_${pl.veg.id}.json`] = { type: 'neoforge:add_features', biomes: viaModifier, features: pl.feature, step: 'vegetal_decoration' };
  }
}

export function validateVegetationModule(p: Project): Issue[] {
  const out: Issue[] = [];
  const ids = new Set<string>();
  const own = new Set(Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean));
  vegetationOf(p).forEach((v, i) => {
    const base = `modules.vegetation.items[${i}]`;
    if (ids.has(v.id)) out.push({ level: 'error', path: `${base}.id`, message: `ID repetido: ${v.id}` });
    ids.add(v.id);
    for (const is of validateVegetation(v)) out.push({ level: 'error', path: `${base}.${is.field}`, message: is.message });
    if (!v.enabled) return;
    if (!v.biomes.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${v.name}: sem biomas — não será gerada.` });
    const ext = v.biomes.filter((b) => !own.has(b));
    if (ext.length) out.push({ level: 'warning', path: `${base}.biomes`, message: `${v.name}: alcance GLOBAL em ${ext.join(', ')} (biome modifier NeoForge: vale em todas as dimensões que usam esses biomas).` });
  });
  return out;
}

/**
 * Paleta: "veg:<id>:biome" | "veg:<id>:reuse" | "veg:<id>:support" (acrescenta) | "veg:<id>:support:<j>" |
 * "veg:<id>:tree:trunk|foliage|dirt" | "veg:<id>:mushroom:cap|stem" | "veg:<id>:mat:<j>".
 */
export function setVegetationField(p: Project, field: string, value: string): Project {
  const [, vid, key, a] = field.split(':');
  return withVegetation(p, vegetationOf(p).map((v) => {
    if (v.id !== vid) return v;
    if (key === 'biome') return v.biomes.includes(value) ? v : { ...v, biomes: [...v.biomes, value] };
    if (key === 'reuse') return { ...v, reuse: value };
    if (key === 'support') return a === undefined ? (v.support.includes(value) ? v : { ...v, support: [...v.support, value] }) : { ...v, support: v.support.map((s, k) => (k === Number(a) ? value : s)) };
    if (key === 'tree' && v.tree) return { ...v, tree: { ...v.tree, [a]: value } };
    if (key === 'mushroom' && v.mushroom) return { ...v, mushroom: { ...v.mushroom, [a]: value } };
    if (key === 'mat' && v.patch) return { ...v, patch: { ...v.patch, materials: v.patch.materials.map((m, k) => (k === Number(a) ? { ...m, state: value } : m)) } };
    return v;
  }));
}
