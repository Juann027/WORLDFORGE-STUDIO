import { oreReferencedIds, vegetationReferencedIds, structureReferencedIds } from '@worldforge/worldgen';
import { dimensionReferencedIds, oresOf, vegetationOf, structuresOf, parseProject, projectBiomes, type Project, type Issue, validateProject, moddedRefs, spawnRulesOf } from '@worldforge/project-core';
export { CREATE_KINDS, createWorldgen } from '@worldforge/project-core';
import { attachCatalogRefs, listCatalogs, validateRefs, type Reference } from './catalog';
type Json = Record<string, unknown>;
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
export function withCatalog(root: string, project: Project, catalog?: string) {
  const id = catalog ?? (typeof project.meta.contentCatalog === 'string' ? project.meta.contentCatalog : listCatalogs(root).some(c=>c.id==='default') ? 'default' : undefined);
  if (!id) return project;
  try { return attachCatalogRefs(root, id, {...project, meta: {...project.meta, contentCatalog: id}}); } catch (e) { if (catalog) throw e; return project; }
}
export function catalogIssues(root: string, project: Project, catalog?: string, includeVanilla=false): Issue[] {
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
  if(includeVanilla) {
    const groups=[
      ...project.dimensions.map(dimensionReferencedIds),
      ...oresOf(project).filter(o=>o.enabled).map(oreReferencedIds),
      ...vegetationOf(project).filter(v=>v.enabled).map(vegetationReferencedIds),
      ...structuresOf(project).filter(s=>s.enabled).map(structureReferencedIds)
    ];
    for(const group of groups) for(const [key,ids] of Object.entries(group)) {
      const kind=({blocks:'block',tags:'block',biomes:'biome',features:'placed_feature',structures:'structure'} as const)[key as 'blocks'];
      if(kind) for(const id of ids as string[]) typed(key==='tags'?'#'+id:id,kind);
    }
  }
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

export function reviewCatalog(root:string,id:string,text:string) {
  const p=withCatalog(root,parseProject(text),id);
  const info=listCatalogs(root).find(s=>s.id===id);
  const issues=catalogIssues(root,p,id,true);
  if(info?.stale||info?.unavailable.length) issues.push({level:'warning',path:'catalog',message:'Snapshot stale or incomplete: '+(info.unavailable.join(', ')||id)});
  return {contentRefs:p.contentRefs,issues};
}
