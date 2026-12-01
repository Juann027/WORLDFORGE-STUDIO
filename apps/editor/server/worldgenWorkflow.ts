import { biomePath, biomeTemplate, projectBiomes, createDimension, parseProject, type Project, type Issue, validateProject } from '@worldforge/project-core';
import { SPAWN_DEFAULTS } from '@worldforge/project-core';
import { ORE_DEFAULTS, STRUCTURE_DEFAULTS, STRUCTURE_SET_DEFAULTS, newVegetation, TERRAIN_PRESET_TYPES, VEG_KINDS, type TerrainPresetType, type VegKind } from '@worldforge/worldgen';
import { attachCatalogRefs, listCatalogs, validateRefs, type Reference } from './catalog';
import { moddedRefs, spawnRulesOf } from '@worldforge/project-core';

type Json = Record<string, unknown>;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
function merge(base: Json, patch: Json): Json {
  const result = {...base};
  for (const [k,v] of Object.entries(patch)) {
    if (FORBIDDEN.has(k)) throw new Error('Forbidden key');
    result[k] = object(v) ? merge(object(base[k]) ? base[k] : {}, v) : v;
  }
  return result;
}
export const CREATE_KINDS = ['dimension', 'biome', 'ore', 'vegetation', 'spawn', 'structure', 'structure_set'] as const;
/** Add an existing WorldForge definition using defaults plus a small set of overrides. */
export function createWorldgen(project: Project, kind: string, id: string, values: Json = {}, preset?: string): Project {
  const p = structuredClone(project);
  const ns = p.meta.namespace;
  if (!object(values) || JSON.stringify(values).length > 32 * 1024) throw new Error('Invalid overrides');
  if (kind === 'dimension' || kind === 'biome') {
    const resourceId = id.includes(':') ? id : ns + ':' + id;
    if (!resourceId.startsWith(ns + ':') || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(resourceId) || resourceId.split(':')[1].split('/').some(x => !x || x === '.' || x === '..')) throw new Error('Use a resource ID in the project namespace');
    if (kind === 'dimension') {
      if (p.dimensions.some(d => d.id === resourceId)) throw new Error('Dimension already exists');
      const type = (preset ?? 'worldforge:ocean_islands') as TerrainPresetType;
      if (!TERRAIN_PRESET_TYPES.includes(type)) throw new Error('Unknown terrain preset');
      const d = createDimension(resourceId, undefined, type);
      if (d.preset.type !== 'worldforge:imported') d.preset.params = merge(d.preset.params as unknown as Json, values) as unknown as typeof d.preset.params;
      p.dimensions.push(d);
    } else {
      const path = biomePath(resourceId);
      if (path in p.resources) throw new Error('Biome already exists');
      p.resources[path] = merge(biomeTemplate(), values);
    }
  } else {
    if (!/^[a-z0-9_]{1,48}$/.test(id)) throw new Error('Use a module ID containing a-z 0-9 _');
    let module: string, list: string, defaults: Json;
    switch (kind) {
      case 'ore': module = 'ores'; list = 'ores'; defaults = ORE_DEFAULTS as unknown as Json; break;
      case 'vegetation': {
        module = 'vegetation'; list = 'items';
        const veg = (preset ?? 'plant') as VegKind;
        if (!VEG_KINDS.includes(veg)) throw new Error('Unknown vegetation preset');
        defaults = newVegetation(veg, id, id) as unknown as Json; break;
      }
      case 'spawn': module = 'mob_spawns'; list = 'rules'; defaults = {...SPAWN_DEFAULTS, entity: 'minecraft:pig'}; break;
      case 'structure': module = 'structures'; list = 'structures'; defaults = {...STRUCTURE_DEFAULTS, template: ''}; break;
      case 'structure_set': module = 'structures'; list = 'sets'; defaults = {...STRUCTURE_SET_DEFAULTS, structures: []}; break;
      default: throw new Error('Unknown creation kind');
    }
    const m = (p.modules[module] ?? {}) as Json;
    const items = (m[list] ?? []) as Json[];
    if (items.some(x => x.id === id)) throw new Error('Module ID already exists');
    p.modules[module] = {...m, [list]: [...items, {...merge({...defaults, name: id}, values), id}]};
  }
  return parseProject(JSON.stringify(p));
}
export function withCatalog(root: string, project: Project, catalog?: string) {
  const id = catalog ?? (typeof project.meta.contentCatalog === 'string' ? project.meta.contentCatalog : listCatalogs(root).some(c=>c.id==='default') ? 'default' : undefined);
  if (!id) return project;
  try { return attachCatalogRefs(root, id, {...project, meta: {...project.meta, contentCatalog: id}}); } catch (e) { if (catalog) throw e; return project; }
}
export function catalogIssues(root: string, project: Project, catalog?: string): Issue[] {
  const id = catalog ?? (typeof project.meta.contentCatalog === 'string' ? project.meta.contentCatalog : undefined);
  if (!id) return [];
  const refs = new Map<string, Reference>();
  const add = (r: Reference) => { if (r.id.replace(/^#/, '').startsWith(project.meta.namespace + ':')) return; refs.set(r.kind + '/' + r.id + '/' + (r.registry ?? '') + '/' + (r.category ?? ''), r); };
  for (const r of moddedRefs(project)) {
    if (r.kind === 'structure_template') continue;
    add({id: r.id, kind: r.kind as Reference['kind']});
  }
  const typed = (v: unknown, kind: Reference['kind'], category?: string) => {
    if (typeof v === 'string') add({id:v,kind:v.startsWith('#')?'tag':kind,registry:v.startsWith('#')?kind:undefined,category});
  };
  for (const b of projectBiomes(project)) {
    if (Array.isArray(b.json.features)) for (const step of b.json.features) {
      if (Array.isArray(step)) step.forEach(f=>typed(f,'placed_feature')); else typed(step,'placed_feature');
    }
    if (object(b.json.spawners)) for (const [category,group] of Object.entries(b.json.spawners)) {
      if (Array.isArray(group)) group.forEach(e=>{if(object(e)) typed(e.type,'entity',category);});
    }
  }
  const visit = (v: unknown) => {
    if (typeof v === 'string') {
      const rl = v.replace(/^#/, '').split('[')[0];
      const ref = project.contentRefs?.[rl];
      if (ref) add({id: v, kind: ref.kind, registry: typeof ref.registry === 'string' ? ref.registry : undefined});
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (object(v)) {
      if (typeof v.Name === 'string' && object(v.Properties)) add({kind: 'block', id: v.Name + '[' + Object.entries(v.Properties).map(([k,val]) => k + '=' + val).join(',') + ']'});
      Object.values(v).forEach(visit);
    }
  };
  visit(project.dimensions); visit(project.resources);
  for (const key of ['ores', 'vegetation', 'structures', 'mob_spawns']) visit(project.modules[key]);
  for (const rule of spawnRulesOf(project)) if (rule.enabled) add({id: rule.entity, kind: 'entity', category: rule.mode === 'add' ? rule.category : undefined});
  const issues: Issue[] = [];
  try {
    const list = [...refs.values()];
    for (let i = 0; i < list.length; i += 100) for (const r of validateRefs(root, id, list.slice(i,i+100))) {
      if (r.level !== 'ok') issues.push({level: r.level === 'error' ? 'error' : 'warning', path: 'contentRefs.' + r.id, message: r.message});
    }
  } catch { issues.push({level: 'warning', path: 'contentRefs', message: 'Catalog unavailable; synchronize before verifying IDs'}); }
  return issues;
}
export function issues(root: string, project: Project, catalog?: string) {
  return [...validateProject(project), ...catalogIssues(root, project, catalog)];
}
