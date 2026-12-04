import { isObject, isValidRL } from '@worldforge/worldgen';
import { biomeIdOfPath, biomePath } from './biomes';
import type { Issue, Project } from './schema';

/**
 * Spawns naturais = `spawners`/`spawn_costs` do bioma (MobSpawnSettings 1.21.1). Biomas do projeto: JSON editado (cópia na
 * exportação, campos desconhecidos preservados). Externos: biome modifiers NeoForge add_spawns/remove_spawns/add_spawn_costs.
 */
export const MOB_CATEGORIES = ['monster', 'creature', 'ambient', 'axolotls', 'underground_water_creature', 'water_creature', 'water_ambient', 'misc'] as const;
export type MobCategory = (typeof MOB_CATEGORIES)[number];

export interface SpawnRule {
  /** ID estável (a-z 0-9 _): nomeia spawn_<id> nos modifiers. */
  id: string;
  name: string;
  enabled: boolean;
  /** add = acrescenta/substitui a entrada; remove = tira a entidade de todas as categorias. */
  mode: 'add' | 'remove';
  /** EntityType (vanilla ou mod). */
  entity: string;
  biomes: string[];
  category: MobCategory;
  weight: number;
  minCount: number;
  maxCount: number;
  /** spawn_costs opcional (potencial de spawn). */
  cost: { energyBudget: number; charge: number } | null;
}
export interface MobSpawnsModule { rules: SpawnRule[]; [k: string]: unknown }

export const SPAWN_DEFAULTS: Omit<SpawnRule, 'id' | 'name' | 'entity'> = { enabled: true, mode: 'add', biomes: [], category: 'creature', weight: 10, minCount: 2, maxCount: 4, cost: null };

export const spawnRulesOf = (p: Project): SpawnRule[] => ((p.modules.mob_spawns as MobSpawnsModule | undefined)?.rules ?? []);
export const withSpawnRules = (p: Project, rules: SpawnRule[]): Project => ({ ...p, modules: { ...p.modules, mob_spawns: { ...((p.modules.mob_spawns as object) ?? {}), rules } } });

export function newSpawnId(rules: readonly { id: string }[], base = 'spawn'): string {
  const clean = base.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'spawn';
  let id = clean, n = 2;
  while (rules.some((o) => o.id === id)) id = `${clean}_${n++}`;
  return id;
}

export interface SpawnEntry { type: string; weight: number; minCount: number; maxCount: number; [k: string]: unknown }
/** Lista de spawns por categoria de um JSON de bioma (entradas malformadas ignoradas na leitura, preservadas na escrita). */
export function biomeSpawners(biome: unknown): Partial<Record<string, SpawnEntry[]>> {
  const s = isObject(biome) && isObject(biome.spawners) ? biome.spawners : {};
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) ? (v.filter((e) => isObject(e) && typeof e.type === 'string') as SpawnEntry[]) : []]));
}

export function validateSpawnRule(r: SpawnRule): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  if (!/^[a-z0-9_]{1,48}$/.test(r.id)) e('id', `ID inválido "${r.id}" (a-z 0-9 _).`);
  if (!isValidRL(r.entity)) e('entity', `EntityType inválido: "${r.entity}"`);
  r.biomes.forEach((b) => { if (!isValidRL(b)) e('biomes', `Bioma inválido: "${b}"`); });
  if (r.mode === 'add') {
    if (!(MOB_CATEGORIES as readonly string[]).includes(r.category)) e('category', `Categoria inválida: ${r.category}`);
    if (!Number.isInteger(r.weight) || r.weight < 1 || r.weight > 100000) e('weight', 'Peso inteiro 1..100000.');
    if (!Number.isInteger(r.minCount) || r.minCount < 1) e('minCount', 'Grupo mínimo ≥ 1.');
    if (!Number.isInteger(r.maxCount) || r.maxCount < r.minCount) e('maxCount', 'Grupo máximo ≥ mínimo.');
    if (r.cost && !(Number.isFinite(r.cost.energyBudget) && Number.isFinite(r.cost.charge) && r.cost.energyBudget > 0)) e('cost', 'energy_budget > 0 e charge numérico.');
  }
  return out;
}

export interface SpawnPlan { rule: SpawnRule; local: string[]; global: string[] }
export function spawnPlans(p: Project, exported: ReadonlySet<string>): SpawnPlan[] {
  return spawnRulesOf(p).filter((r) => r.enabled).map((r) => {
    const local = r.biomes.filter((b) => exported.has(biomePath(b)));
    return { rule: r, local, global: r.biomes.filter((b) => !local.includes(b)) };
  });
}

const entry = (r: SpawnRule): SpawnEntry => ({ type: r.entity, weight: r.weight, minCount: r.minCount, maxCount: r.maxCount });

/**
 * Aplica as regras (mesma ordem de fases do NeoForge: todas as adições, depois as remoções). Biomas do projeto: cópia do
 * JSON com a entrada substituída/acrescentada na categoria (demais entradas, categorias e campos preservados). Externos:
 * modifiers. Não altera `project.resources`.
 */
export function applySpawns(p: Project, out: Record<string, unknown>): void {
  const ns = p.meta.namespace;
  const plans = spawnPlans(p, new Set(Object.keys(out)));
  const edit = (b: string, f: (json: Record<string, unknown>) => void) => {
    const path = biomePath(b);
    const json = structuredClone(out[path]) as Record<string, unknown>;
    f(json);
    out[path] = json;
  };
  for (const pl of plans.filter((x) => x.rule.mode === 'add')) {
    const r = pl.rule;
    for (const b of pl.local) edit(b, (json) => {
      const sp = (isObject(json.spawners) ? json.spawners : (json.spawners = {})) as Record<string, unknown>;
      const list = Array.isArray(sp[r.category]) ? (sp[r.category] as unknown[]) : [];
      const i = list.findIndex((e) => isObject(e) && e.type === r.entity);
      sp[r.category] = i >= 0 ? list.map((e, k) => (k === i ? { ...(e as object), ...entry(r) } : e)) : [...list, entry(r)];
      if (r.cost) {
        const costs = (isObject(json.spawn_costs) ? json.spawn_costs : (json.spawn_costs = {})) as Record<string, unknown>;
        costs[r.entity] = { energy_budget: r.cost.energyBudget, charge: r.cost.charge };
      }
    });
    if (pl.global.length) {
      out[`data/${ns}/neoforge/biome_modifier/spawn_${r.id}.json`] = { type: 'neoforge:add_spawns', biomes: pl.global, spawners: entry(r) };
      if (r.cost) out[`data/${ns}/neoforge/biome_modifier/spawn_cost_${r.id}.json`] = { type: 'neoforge:add_spawn_costs', biomes: pl.global, entity_types: r.entity, spawn_cost: { energy_budget: r.cost.energyBudget, charge: r.cost.charge } };
    }
  }
  for (const pl of plans.filter((x) => x.rule.mode === 'remove')) {
    const r = pl.rule;
    for (const b of pl.local) edit(b, (json) => {
      if (!isObject(json.spawners)) return;
      const sp = json.spawners as Record<string, unknown>;
      for (const k of Object.keys(sp)) if (Array.isArray(sp[k])) sp[k] = (sp[k] as unknown[]).filter((e) => !(isObject(e) && e.type === r.entity));
    });
    if (pl.global.length) out[`data/${ns}/neoforge/biome_modifier/spawn_${r.id}.json`] = { type: 'neoforge:remove_spawns', biomes: pl.global, entity_types: r.entity };
  }
}

export function validateSpawns(p: Project): Issue[] {
  const out: Issue[] = [];
  const ids = new Set<string>();
  const own = new Set(Object.keys(p.resources).map(biomeIdOfPath).filter(Boolean));
  const rules = spawnRulesOf(p);
  rules.forEach((r, i) => {
    const base = `modules.mob_spawns.rules[${i}]`;
    if (ids.has(r.id)) out.push({ level: 'error', path: `${base}.id`, message: `ID repetido: ${r.id}` });
    ids.add(r.id);
    for (const is of validateSpawnRule(r)) out.push({ level: 'error', path: `${base}.${is.field}`, message: is.message });
    if (!r.enabled) return;
    const w = (message: string) => out.push({ level: 'warning', path: base, message: `${r.name}: ${message}` });
    if (!r.biomes.length) w('sem biomas — sem efeito.');
    const ext = r.biomes.filter((b) => !own.has(b));
    if (ext.length) w(`alcance GLOBAL em ${ext.join(', ')} (biome modifier NeoForge ${r.mode === 'add' ? 'add_spawns' : 'remove_spawns'}: vale em todas as dimensões que usam esses biomas; exige NeoForge).`);
    if (r.mode !== 'add') return;
    if (ext.length) w(`em biomas externos o NeoForge usa a categoria NATURAL da entidade (ignora "${r.category}").`);
    if (ext.length && r.cost) w('add_spawn_costs do NeoForge 21.1 aplica o custo em TODOS os biomas (não filtra por bioma).');
    if (r.category === 'misc') w('categoria misc não tem spawn natural.');
    const natural = p.contentRefs?.[r.entity]?.category;
    if (typeof natural === 'string' && natural.toLowerCase() !== r.category) w(`categoria natural da entidade é "${natural.toLowerCase()}"; em "${r.category}" segue o limite e as regras dessa categoria.`);
    if (rules.some((o) => o !== r && o.enabled && o.mode === 'remove' && o.entity === r.entity && o.biomes.some((b) => r.biomes.includes(b)))) w('há uma regra de remoção da mesma entidade nesses biomas: remoções rodam depois das adições (como no NeoForge).');
  });
  return out;
}

/** Paleta: "spawn:<id>:entity" | "spawn:<id>:biome". */
export function setSpawnField(p: Project, field: string, value: string): Project {
  const [, rid, key] = field.split(':');
  return withSpawnRules(p, spawnRulesOf(p).map((r) => (r.id !== rid ? r : key === 'entity' ? { ...r, entity: value } : key === 'biome' && !r.biomes.includes(value) ? { ...r, biomes: [...r.biomes, value] } : r)));
}

/** Remove uma entrada existente diretamente do JSON de um bioma do projeto (edição do recurso; desfazível). */
export function removeBiomeSpawn(p: Project, biome: string, category: string, index: number): Project {
  const path = biomePath(biome);
  const json = structuredClone(p.resources[path]) as Record<string, unknown>;
  const sp = (isObject(json) ? json.spawners : null) as unknown as Record<string, unknown> | null;
  if (!sp || typeof sp !== "object" || !Array.isArray(sp[category])) return p;
  sp[category] = (sp[category] as unknown[]).filter((_, i) => i !== index);
  return { ...p, resources: { ...p.resources, [path]: json } };
}

export function spawnReferencedIds(r: SpawnRule): { entities: string[]; biomes: string[] } {
  return { entities: isValidRL(r.entity) ? [r.entity] : [], biomes: [...new Set(r.biomes)] };
}
