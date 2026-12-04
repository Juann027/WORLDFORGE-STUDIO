// 1.3: worldforge-patch — edição incremental e cirúrgica de worldgen (IA, CLI, MCP, editor). Cada operação toca só o
// recurso/campo nomeado; o resto do projeto (e dos JSON) fica byte a byte igual. Determinístico.
import {
  COMBINE_OPS, SURFACE_TEMPLATES, TERRAIN_COMPONENT_KINDS, COMPONENT_DEFAULTS, buildSurfaceRule, compileComponent, getAt, insertComponent, insertSurfaceRule, isObject, isTerrainPreset,
  moveSurfaceRule, parseRL, removeComponent, removeSurfaceRule, setAt, buildCarver, CARVER_DEFAULTS, CARVER_TYPES,
  type CombineOp, type JsonPath, type SurfaceTemplate, type SurfaceTemplateParams, type TerrainComponent, type TerrainComponentKind, type TerrainParams, type CarverDef, type CarverType,
} from '@worldforge/worldgen';
import { resourceSha } from './worldgenImport';
import { importedDimensionResources } from './worldgenImport';
import type { Project, TerrainPreset } from './schema';

export const PATCH_FORMAT = 'worldforge-patch';
export const PATCH_OPS = ['set', 'remove', 'insert', 'scale', 'create', 'delete', 'frequency', 'feature.add', 'feature.remove', 'feature.move', 'carver.add', 'carver.remove', 'carver.create', 'component.add', 'component.remove', 'component.set', 'surface.insert', 'surface.remove', 'surface.move', 'params'] as const;
export type PatchOpName = (typeof PATCH_OPS)[number];

export interface PatchOp {
  op: PatchOpName;
  /** Recurso: caminho lógico (data/…json) ou "@kind/namespace:id" (ex.: @placed_feature/respectcraft:twisted_trees). */
  resource?: string;
  /** Caminho no JSON: lista ou JSON Pointer ("/noise_router/final_density"). */
  path?: JsonPath | string;
  value?: unknown;
  factor?: number;
  index?: number;
  to?: number;
  biome?: string;
  /** Etapa de geração: índice 0..10 ou nome (vegetal_decoration…). */
  step?: number | string;
  feature?: string;
  carver?: string;
  /** Etapa de carver: air (padrão) ou liquid. */
  carving?: 'air' | 'liquid';
  dimension?: string;
  component?: Partial<TerrainComponent> & { kind?: TerrainComponentKind };
  combine?: CombineOp;
  weight?: number;
  template?: SurfaceTemplate;
  params?: SurfaceTemplateParams | Record<string, unknown>;
  carverDef?: Partial<CarverDef> & { type?: CarverType };
  id?: string;
  note?: string;
}
export interface WorldgenPatch { format: typeof PATCH_FORMAT; version: 1; description?: string; namespace?: string; target?: unknown; base?: Record<string, string>; ops: PatchOp[] }
export interface PatchChange { op: string; resource: string; path: JsonPath; before?: unknown; after?: unknown }
export interface PatchResult { project: Project; changes: PatchChange[]; touched: string[]; warnings: string[] }

export const DECORATION_STEPS = ['raw_generation', 'lakes', 'local_modifications', 'underground_structures', 'surface_structures', 'strongholds', 'underground_ores', 'underground_decoration', 'fluid_springs', 'vegetal_decoration', 'top_layer_modification'] as const;
const stepIndex = (s: number | string | undefined) => { const i = typeof s === 'number' ? s : DECORATION_STEPS.indexOf((s ?? 'vegetal_decoration') as never); if (!(i >= 0 && i <= 10)) throw new Error(`Etapa inválida: ${String(s)}`); return i; };

const FOLDERS: Record<string, string> = { dimension: 'dimension', dimension_type: 'dimension_type' };
/** "@kind/ns:id" ou caminho lógico → caminho do recurso. Tags: "@tag/<registry>/ns:id". */
export function resourcePath(ref: string): string {
  if (ref.startsWith('data/')) return ref;
  const m = /^@([a-z_]+)\/(?:([a-z_/]+)\/)?([a-z0-9_.-]+:[a-z0-9_./-]+)$/.exec(ref);
  if (!m) throw new Error(`Referência de recurso inválida: ${ref} (use data/…json ou @kind/ns:id)`);
  const { namespace, path } = parseRL(m[3]);
  if (m[1] === 'tag') return `data/${namespace}/tags/${m[2] ?? 'block'}/${path}.json`;
  return `data/${namespace}/${FOLDERS[m[1]] ?? `worldgen/${m[1]}`}/${path}.json`;
}
const pointer = (p: JsonPath | string | undefined): JsonPath => {
  if (p === undefined) return [];
  if (Array.isArray(p)) return p;
  return p.split('/').filter((x, i) => i > 0 || x !== '').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~')).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
};

const scaleNumber = (v: number, f: number, int: boolean) => (int ? Math.max(0, Math.round(v * f)) : Math.round(v * f * 1e6) / 1e6);
/** Escala números ou IntProvider/FloatProvider (constant/uniform/biased_to_bottom/clamped/trapezoid/weighted_list). */
function scaleValue(v: unknown, f: number, int: boolean): unknown {
  if (typeof v === 'number') return scaleNumber(v, f, int && Number.isInteger(v));
  if (!isObject(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = ['value', 'min_inclusive', 'max_inclusive', 'max_exclusive', 'min', 'max', 'plateau'].includes(k) || k === 'distribution' || k === 'source' || k === 'data' ? scaleValue(x, f, int) : Array.isArray(x) ? x.map((y) => scaleValue(y, f, int)) : x;
  return out;
}

/** Ajusta a frequência de uma placed_feature: count, noise_threshold_count, noise_based_count, count_on_every_layer, rarity_filter. */
export function scaleFeatureFrequency(json: unknown, factor: number): { json: unknown; changed: { path: JsonPath; before: unknown; after: unknown }[] } {
  if (!isObject(json) || !Array.isArray(json.placement)) throw new Error('Não é uma placed_feature (sem placement).');
  const changed: { path: JsonPath; before: unknown; after: unknown }[] = [];
  let out: unknown = json;
  (json.placement as unknown[]).forEach((m, i) => {
    if (!isObject(m)) return;
    const t = String(m.type).replace(/^minecraft:/, '');
    const set = (k: string, v: unknown) => { changed.push({ path: ['placement', i, k], before: m[k], after: v }); out = setAt(out, ['placement', i, k], v); };
    if (t === 'count' || t === 'count_on_every_layer') set('count', scaleValue(m.count, factor, true));
    else if (t === 'noise_threshold_count') { set('below_noise', scaleValue(m.below_noise, factor, true)); set('above_noise', scaleValue(m.above_noise, factor, true)); }
    else if (t === 'noise_based_count') set('noise_to_count_ratio', scaleValue(m.noise_to_count_ratio, factor, true));
    else if (t === 'rarity_filter' && typeof m.chance === 'number') set('chance', Math.max(1, Math.round(m.chance / factor)));
  });
  if (!changed.length) throw new Error('placed_feature sem modificador de contagem (count/noise_threshold_count/noise_based_count/rarity_filter).');
  return { json: out, changed };
}

function noiseSettingsOf(p: Project, dimension: string): string {
  const d = p.dimensions.find((x) => x.id === dimension);
  if (!d) throw new Error(`Dimensão inexistente: ${dimension}`);
  if (d.preset.type !== 'worldforge:imported') throw new Error('Dimensão gerada: use component.* sem resource (componentes do preset).');
  const ns = importedDimensionResources(p, (d.preset as { source: string }).source).noiseSettings;
  if (!ns) throw new Error(`noise_settings de ${dimension} não está no projeto.`);
  return ns;
}
const terrainParams = (p: Project, dimension?: string) => {
  const d = dimension ? p.dimensions.find((x) => x.id === dimension) : undefined;
  return d && isTerrainPreset(d.preset.type) ? d : undefined;
};

/** Aplica o patch ao projeto (cópia). Conflito de base, recurso ausente ou operação inválida = erro, nada aplicado. */
export function applyWorldgenPatch(project: Project, patch: WorldgenPatch | unknown): PatchResult {
  if (!isObject(patch) || patch.format !== PATCH_FORMAT || patch.version !== 1 || !Array.isArray(patch.ops)) throw new Error('Não é um worldforge-patch v1 (format, version, ops).');
  if (patch.ops.length > 512) throw new Error('Patch acima de 512 operações.');
  let p = structuredClone(project);
  const changes: PatchChange[] = [], touched = new Set<string>(), warnings: string[] = [];
  for (const [ref, sha] of Object.entries((patch.base ?? {}) as Record<string, string>)) {
    const path = resourcePath(ref);
    if (!(path in p.resources)) throw new Error(`Base: ${path} não existe no projeto.`);
    if (resourceSha(p.resources[path]) !== sha) throw new Error(`Conflito: ${path} mudou desde a base do patch (sha256 diferente).`);
  }
  const res = (o: PatchOp, must = true) => {
    const path = resourcePath(o.resource ?? '');
    if (must && !(path in p.resources)) throw new Error(`Recurso ausente: ${path}`);
    return path;
  };
  const write = (o: PatchOp, path: string, at: JsonPath, before: unknown, after: unknown, json: unknown) => {
    p = { ...p, resources: { ...p.resources, [path]: json } }; touched.add(path); changes.push({ op: o.op, resource: path, path: at, before, after });
  };
  (patch.ops as unknown as PatchOp[]).forEach((o, n) => {
    const at = `ops[${n}] ${o.op}`;
    try {
      switch (o.op) {
        case 'set': case 'remove': {
          const path = res(o), jp = pointer(o.path), cur = p.resources[path];
          write(o, path, jp, getAt(cur, jp), o.op === 'set' ? o.value : undefined, removeAware(cur, jp, o.op === 'set' ? o.value : undefined));
          break;
        }
        case 'insert': {
          const path = res(o), jp = pointer(o.path), arr = getAt(p.resources[path], jp);
          if (!Array.isArray(arr)) throw new Error('destino não é lista');
          const c = [...arr]; c.splice(o.index ?? c.length, 0, o.value);
          write(o, path, jp, arr, c, setAt(p.resources[path], jp, c));
          break;
        }
        case 'scale': {
          const path = res(o), jp = pointer(o.path), v = getAt(p.resources[path], jp);
          if (typeof o.factor !== 'number' || !(o.factor > 0)) throw new Error('factor > 0 obrigatório');
          const nv = scaleValue(v, o.factor, typeof v === 'number' ? Number.isInteger(v) : true);
          write(o, path, jp, v, nv, setAt(p.resources[path], jp, nv));
          break;
        }
        case 'frequency': {
          const path = o.resource ? res(o) : resourcePath(`@placed_feature/${o.feature}`);
          if (!(path in p.resources)) throw new Error(`placed_feature ${o.feature ?? o.resource} não está no projeto (externa: use um biome modifier ou importe-a).`);
          if (typeof o.factor !== 'number' || !(o.factor > 0)) throw new Error('factor > 0 obrigatório');
          const r = scaleFeatureFrequency(p.resources[path], o.factor);
          p = { ...p, resources: { ...p.resources, [path]: r.json } }; touched.add(path);
          for (const c of r.changed) changes.push({ op: o.op, resource: path, ...c });
          if (r.changed.every((c) => JSON.stringify(c.before) === JSON.stringify(c.after))) warnings.push(`${at}: arredondamento manteve as contagens.`);
          break;
        }
        case 'create': {
          const path = res(o, false);
          if (path in p.resources) throw new Error(`${path} já existe (use set).`);
          write(o, path, [], undefined, o.value, structuredClone(o.value));
          break;
        }
        case 'delete': {
          const path = res(o);
          const r = { ...p.resources }; const before = r[path]; delete r[path];
          p = { ...p, resources: r }; touched.add(path); changes.push({ op: o.op, resource: path, path: [], before });
          break;
        }
        case 'feature.add': case 'feature.remove': case 'feature.move': {
          const path = resourcePath(o.resource ?? `@biome/${o.biome}`);
          if (!(path in p.resources)) throw new Error(`Bioma ausente: ${path}`);
          const feats = (getAt(p.resources[path], ['features']) as unknown[][] | undefined) ?? [];
          const steps = Array.from({ length: Math.max(feats.length, 11) }, (_, i) => [...((feats[i] as string[]) ?? [])]);
          if (!o.feature) throw new Error('feature obrigatório');
          if (o.op === 'feature.add') { const s = stepIndex(o.step); if (steps[s].includes(o.feature)) throw new Error('feature já presente nesta etapa'); steps[s].splice(o.index ?? steps[s].length, 0, o.feature); }
          else {
            const s = o.step !== undefined ? stepIndex(o.step) : steps.findIndex((x) => x.includes(o.feature!));
            const i = s >= 0 ? steps[s].indexOf(o.feature) : -1;
            if (i < 0) throw new Error(`feature ${o.feature} não está no bioma`);
            steps[s].splice(i, 1);
            if (o.op === 'feature.move') steps[s].splice(Math.max(0, Math.min(o.to ?? 0, steps[s].length)), 0, o.feature);
          }
          let len = feats.length; steps.forEach((x, i) => { if (x.length) len = Math.max(len, i + 1); });
          const out = steps.slice(0, len);
          write(o, path, ['features'], feats, out, setAt(p.resources[path], ['features'], out));
          break;
        }
        case 'carver.add': case 'carver.remove': {
          const path = resourcePath(o.resource ?? `@biome/${o.biome}`);
          if (!(path in p.resources)) throw new Error(`Bioma ausente: ${path}`);
          if (!o.carver) throw new Error('carver obrigatório');
          const step = o.carving ?? 'air';
          const cur = getAt(p.resources[path], ['carvers', step]);
          const list = Array.isArray(cur) ? [...cur as string[]] : typeof cur === 'string' ? [cur] : [];
          if (o.op === 'carver.add') { if (list.includes(o.carver)) throw new Error('carver já presente'); list.push(o.carver); }
          else { if (!list.includes(o.carver)) throw new Error('carver ausente'); list.splice(list.indexOf(o.carver), 1); }
          write(o, path, ['carvers', step], cur, list, setAt(p.resources[path], ['carvers', step], list));
          break;
        }
        case 'carver.create': {
          if (!o.id) throw new Error('id (ns:nome) obrigatório');
          const path = resourcePath(`@configured_carver/${o.id}`);
          if (path in p.resources) throw new Error(`${path} já existe`);
          const t = (o.carverDef?.type ?? 'minecraft:cave') as CarverType;
          if (!(CARVER_TYPES as readonly string[]).includes(t)) throw new Error(`tipo de carver: ${CARVER_TYPES.join('|')}`);
          const json = buildCarver({ ...CARVER_DEFAULTS[t], ...o.carverDef, type: t });
          write(o, path, [], undefined, json, json);
          break;
        }
        case 'component.add': case 'component.remove': case 'component.set': {
          const td = terrainParams(p, o.dimension);
          if (td) { // dimensão gerada: lista de componentes do preset
            const params = (td.preset as TerrainPreset).params as TerrainParams;
            let list = [...(params.components ?? [])];
            if (o.op === 'component.add') {
              const kind = (o.component?.kind ?? 'floating') as TerrainComponentKind;
              if (!(TERRAIN_COMPONENT_KINDS as readonly string[]).includes(kind)) throw new Error(`kind: ${TERRAIN_COMPONENT_KINDS.join('|')}`);
              const id = o.component?.id ?? `${kind}_${list.length + 1}`;
              if (list.some((c) => c.id === id)) throw new Error(`componente ${id} já existe`);
              list.push({ ...structuredClone(COMPONENT_DEFAULTS[kind]), enabled: true, ...o.component, id, kind } as TerrainComponent);
            } else {
              const id = o.component?.id ?? o.id;
              if (!list.some((c) => c.id === id)) throw new Error(`componente ${id} inexistente`);
              list = o.op === 'component.remove' ? list.filter((c) => c.id !== id) : list.map((c) => (c.id === id ? { ...c, ...o.component, id: c.id } as TerrainComponent : c));
            }
            const before = params.components;
            p = { ...p, dimensions: p.dimensions.map((d) => (d.id === td.id ? { ...d, preset: { ...d.preset, params: { ...params, components: list } } as TerrainPreset } : d)) };
            changes.push({ op: o.op, resource: `dimension:${td.id}`, path: ['preset', 'params', 'components'], before, after: list });
            break;
          }
          // dimensão importada (ou noise_settings explícito): edição da final_density nativa
          const path = o.resource ? res(o) : noiseSettingsOf(p, o.dimension ?? '');
          const fdPath: JsonPath = ['noise_router', 'final_density'];
          const fd = getAt(p.resources[path], fdPath);
          if (o.op === 'component.add') {
            const kind = (o.component?.kind ?? 'floating') as TerrainComponentKind;
            const comp = { ...structuredClone(COMPONENT_DEFAULTS[kind]), enabled: true, id: o.component?.id ?? `${kind}_1`, ...o.component, kind } as TerrainComponent;
            const ns = path.split('/')[1];
            const base = path.replace(/^data\/[^/]+\/worldgen\/noise_settings\//, '').replace(/\.json$/, '').replace(/\//g, '_');
            const compiled = compileComponent(comp, `${ns}:${base}_c_${comp.id}`);
            const op = o.combine ?? comp.combine;
            if (!(COMBINE_OPS as readonly string[]).includes(op)) throw new Error(`combine: ${COMBINE_OPS.join('|')}`);
            const nfd = insertComponent(fd, compiled.density, op, o.weight ?? comp.weight);
            write(o, path, fdPath, fd, nfd, setAt(p.resources[path], fdPath, nfd));
            for (const [id, json] of Object.entries(compiled.noises)) { const r = parseRL(id); const np = `data/${r.namespace}/worldgen/noise/${r.path}.json`; if (!(np in p.resources)) write(o, np, [], undefined, json, json); }
          } else if (o.op === 'component.remove') {
            const jp = pointer(o.path);
            const nfd = removeComponent(fd, jp.slice(0, 2).join('/') === 'noise_router/final_density' ? jp.slice(2) : jp);
            write(o, path, fdPath, fd, nfd, setAt(p.resources[path], fdPath, nfd));
          } else {
            const jp = pointer(o.path);
            const full = jp[0] === 'noise_router' ? jp : [...fdPath, ...jp];
            write(o, path, full, getAt(p.resources[path], full), o.value, setAt(p.resources[path], full, o.value));
          }
          break;
        }
        case 'surface.insert': case 'surface.remove': case 'surface.move': {
          const rule = o.template ? buildSurfaceRule(o.template, (o.params ?? { block: 'minecraft:stone' }) as SurfaceTemplateParams) : o.value;
          if (o.template && !(SURFACE_TEMPLATES as readonly string[]).includes(o.template)) throw new Error(`template: ${SURFACE_TEMPLATES.join('|')}`);
          const td = terrainParams(p, o.dimension);
          if (td) {
            const params = (td.preset as TerrainPreset).params as TerrainParams;
            const list = [...(params.surfaceRules ?? [])];
            if (o.op === 'surface.insert') list.splice(o.index ?? list.length, 0, rule);
            else if (o.op === 'surface.remove') list.splice(o.index ?? -1, 1);
            else { const [x] = list.splice(o.index ?? 0, 1); list.splice(o.to ?? 0, 0, x); }
            p = { ...p, dimensions: p.dimensions.map((d) => (d.id === td.id ? { ...d, preset: { ...d.preset, params: { ...params, surfaceRules: list } } as TerrainPreset } : d)) };
            changes.push({ op: o.op, resource: `dimension:${td.id}`, path: ['preset', 'params', 'surfaceRules'], before: params.surfaceRules, after: list });
            break;
          }
          const path = o.resource ? res(o) : noiseSettingsOf(p, o.dimension ?? '');
          const sp: JsonPath = ['surface_rule'], cur = getAt(p.resources[path], sp), seq = pointer(o.path);
          const next = o.op === 'surface.insert' ? insertSurfaceRule(cur, seq, o.index ?? 0, rule) : o.op === 'surface.remove' ? removeSurfaceRule(cur, seq, o.index ?? 0) : moveSurfaceRule(cur, seq, o.index ?? 0, o.to ?? 0);
          write(o, path, sp, cur, next, setAt(p.resources[path], sp, next));
          break;
        }
        case 'params': {
          const td = terrainParams(p, o.dimension);
          if (!td || !isObject(o.value)) throw new Error('params exige dimension gerada (preset) e value objeto');
          const params = (td.preset as TerrainPreset).params;
          const next = { ...params, ...o.value } as TerrainParams;
          p = { ...p, dimensions: p.dimensions.map((d) => (d.id === td.id ? { ...d, preset: { ...d.preset, params: next } as TerrainPreset } : d)) };
          changes.push({ op: o.op, resource: `dimension:${td.id}`, path: ['preset', 'params'], before: Object.fromEntries(Object.keys(o.value).map((k) => [k, (params as unknown as Record<string, unknown>)[k]])), after: o.value });
          break;
        }
        default: throw new Error(`operação desconhecida (${PATCH_OPS.join(', ')})`);
      }
    } catch (e) { throw new Error(`${at}: ${(e as Error).message}`); }
  });
  return { project: p, changes, touched: [...touched].sort(), warnings };
}

/** setAt que remove chave de objeto ou elemento de lista quando value === undefined. */
function removeAware(root: unknown, path: JsonPath, value: unknown): unknown {
  if (value !== undefined) return setAt(root, path, value);
  if (!path.length) throw new Error('não é possível remover a raiz (use delete)');
  const parent = getAt(root, path.slice(0, -1)), k = path[path.length - 1];
  if (Array.isArray(parent)) return setAt(root, path.slice(0, -1), parent.filter((_, i) => i !== k));
  if (!isObject(parent) || !(String(k) in parent)) throw new Error(`campo inexistente: ${path.join('.')}`);
  return setAt(root, path, undefined);
}

/** Esquema compacto das operações (Creation Kit, MCP, contexto). */
export const PATCH_SCHEMA = {
  format: PATCH_FORMAT, version: 1,
  envelope: '{format:"worldforge-patch",version:1,description?,base?:{"<resource>":"<sha256 do contexto>"},ops:[…]}',
  resource: 'data/<ns>/…/<id>.json ou @kind/ns:id (kind = biome|placed_feature|configured_feature|noise_settings|density_function|noise|configured_carver|dimension|dimension_type; @tag/<registry>/ns:id)',
  path: 'lista de chaves/índices ou JSON Pointer "/a/0/b"',
  ops: {
    set: '{resource,path,value}', remove: '{resource,path}', insert: '{resource,path(lista),index?,value}', scale: '{resource,path,factor} (inteiros arredondados; Int/FloatProviders escalados)',
    create: '{resource,value}', delete: '{resource}',
    frequency: '{feature:"ns:id"|resource,factor} — count/noise_threshold_count/noise_based_count/rarity_filter da placed_feature',
    'feature.add': '{biome,feature,step?(nome|0..10, padrão vegetal_decoration),index?}', 'feature.remove': '{biome,feature,step?}', 'feature.move': '{biome,feature,to,step?}',
    'carver.add': '{biome,carver,carving?:air|liquid}', 'carver.remove': '{biome,carver}', 'carver.create': '{id:"ns:nome",carverDef:{type,probability,minY,maxY,yScale,lavaLevel,replaceable,…}}',
    'component.add': '{dimension|resource(noise_settings),component:{kind,id?,yMin,yMax,baseY,scale,amplitude,density,frequency,falloff,verticalScale,noise?},combine?:union|intersect|subtract|blend|add,weight?}',
    'component.set': 'gerada: {dimension,component:{id,…campos}}; importada: {dimension|resource,path(na final_density),value}', 'component.remove': 'gerada: {dimension,id}; importada: {dimension|resource,path}',
    'surface.insert': '{dimension|resource,path?(sequência),index,template?,params?|value(regra nativa)}', 'surface.remove': '{…,path?,index}', 'surface.move': '{…,path?,index,to}',
    params: '{dimension (gerada),value:{campo:valor}}',
  },
  componentKinds: TERRAIN_COMPONENT_KINDS, combineOps: COMBINE_OPS, surfaceTemplates: SURFACE_TEMPLATES, decorationSteps: DECORATION_STEPS, carverTypes: CARVER_TYPES,
} as const;
