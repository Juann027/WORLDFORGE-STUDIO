import { dimensionReferencedIds } from './dimensions';
import { diffValues } from './diff';
import { biomePath, projectBiomes } from './biomes';
import { binaryResources } from './structures';
import { effectiveDependencies, type Binaries } from './exports';
import { createWorldgen, mergeValues } from './worldgenCreation';
import { portableKinds, checkValues, type Kind } from './blueprintSchema';
import { validateProject } from './project';
import { TARGET, type Issue, type Project } from './schema';
import { importEntries, type ImportEntry } from './importers';
import { sha256 } from './sha256';

type Obj = Record<string, unknown>;
export const isRecord = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const forbidden = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype']);
const unsafe = (s: string) => /[\\\u0000-\u001f]|(?:^|[:/])\.{1,2}(?:$|[/:[\]])/.test(s);
export const limits = {
  json: 512 * 1024,
  operations: 128,
  depth: 32,
  archive: 8 * 1024 * 1024,
  asset: 1024 * 1024,
  total: 4 * 1024 * 1024,
  files: 128,
};
export function readData(text: string): unknown {
  if (text.length > limits.json || new TextEncoder().encode(text).length > limits.json)
    throw new Error('JSON exceeds 512 KiB');
  const root: unknown = JSON.parse(text);
  // JSON.parse keeps only the last duplicate member. Reject ambiguity before resolution.
  const frames: Set<string>[] = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\]]/g;
  for (const m of text.matchAll(tokens)) {
    const token = m[0];
    if (token === '{' || token === '[') {
      if (frames.length > limits.depth) throw new Error('JSON exceeds depth limit');
      frames.push(new Set());
    } else if (token === '}' || token === ']') frames.pop();
    else if (
      text
        .slice(m.index! + token.length)
        .trimStart()
        .startsWith(':')
    ) {
      const key = JSON.parse(token) as string,
        frame = frames.at(-1)!;
      if (frame.has(key)) throw new Error('Duplicate JSON field: ' + key);
      frame.add(key);
    }
  }
  let nodes = 0;
  function visit(v: unknown, depth: number) {
    if (++nodes > 32000 || depth > limits.depth) throw new Error('JSON exceeds complexity limit');
    if (typeof v === 'string' && (v.length > 4096 || unsafe(v))) throw new Error('Unsafe or oversized string');
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Invalid number');
    if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        if (forbidden.has(k) || unsafe(k)) throw new Error('Forbidden key ' + k);
        visit(x, depth + 1);
      }
  }
  visit(root, 0);
  return root;
}
export function keys(v: unknown, allowed: string[], path: string): asserts v is Obj {
  if (!isRecord(v)) throw new Error(path + ' must be an object');
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw new Error(path + '.' + k + ' is unsupported');
}
const resourceKind = (kind: Kind) => kind === 'dimension' || kind === 'biome';
const lists = {
  calamidade_scene: ['calamidade', 'scenes'],
  ore: ['ores', 'ores'],
  vegetation: ['vegetation', 'items'],
  spawn: ['mob_spawns', 'rules'],
  structure: ['structures', 'structures'],
  structure_set: ['structures', 'sets'],
  piece: ['structures', 'pieces'],
  pool: ['structures', 'pools'],
} as const;
function rows(p: Project, kind: keyof typeof lists): Obj[] {
  const [module, list] = lists[kind];
  return ((p.modules[module] as Obj)?.[list] ?? []) as Obj[];
}
export function definitionIds(p: Project, kind: Kind): string[] {
  if (kind === 'dimension') return p.dimensions.map((x) => x.id);
  if (kind === 'biome') return projectBiomes(p).map((x) => x.id);
  return rows(p, kind).map((x) => String(x.id));
}
function definition(p: Project, kind: Kind, id: string): Obj | undefined {
  if (kind === 'dimension') {
    const d = p.dimensions.find((x) => x.id === id);
    if (d?.preset.type === 'worldforge:imported')
      throw new Error('Imported dimensions require the visual resource editor');
    return d?.preset.params as unknown as Obj;
  }
  if (kind === 'biome') return p.resources[biomePath(id)] as Obj | undefined;
  return rows(p, kind).find((x) => x.id === id);
}
function change(p: Project, kind: Kind, id: string, values?: Obj) {
  if (kind === 'dimension') {
    if (!values) p.dimensions = p.dimensions.filter((x) => x.id !== id);
    else {
      const d = p.dimensions.find((x) => x.id === id)!;
      if (d.preset.type !== 'worldforge:imported')
        Object.assign(d.preset, { params: mergeValues(definition(p, kind, id)!, values) });
    }
  } else if (kind === 'biome') {
    const path = biomePath(id);
    if (values) p.resources[path] = mergeValues(definition(p, kind, id)!, values);
    else {
      delete p.resources[path];
      delete p.resourceOrigins?.[path];
    }
  } else {
    const [module, list] = lists[kind];
    const items = rows(p, kind);
    (p.modules[module] as Obj)[list] = values
      ? items.map((x) => (x.id === id ? mergeValues(x, values) : x))
      : items.filter((x) => x.id !== id);
  }
}
interface Operation {
  kind: Kind;
  id: string;
  op: 'create' | 'edit' | 'remove';
  values: Obj;
  preset?: string;
}
function operations(text: string, p: Project) {
  const b = readData(text);
  keys(b, ['format', 'version', 'target', 'definitions'], 'blueprint');
  if (b.format !== 'worldforge-blueprint' || b.version !== 1)
    throw new Error('Unsupported blueprint format/version');
  if (b.target !== undefined) {
    keys(b.target, ['minecraft', 'loader'], 'target');
    if (b.target.minecraft !== p.meta.minecraft || b.target.loader !== p.meta.loader.name)
      throw new Error('target: incompatible Minecraft/loader');
  }
  if (p.meta.minecraft !== TARGET.minecraft || p.meta.loader.name !== TARGET.loader)
    throw new Error('Unsupported target project');
  if (!Array.isArray(b.definitions) || b.definitions.length > limits.operations)
    throw new Error('definitions: expected up to 128 operations');
  const aliases = new Map<string, string>();
  const result = b.definitions.map((v: unknown, i: number): Operation => {
    const path = 'definitions/' + i;
    keys(v, ['kind', 'id', 'op', 'values', 'preset'], path);
    const kind = v.kind as Kind;
    if (!portableKinds.includes(kind)) throw new Error(path + '/kind: unsupported');
    if (
      typeof v.id !== 'string' ||
      forbidden.has(v.id) ||
      !(
        /^[a-z0-9_]{1,48}$/.test(v.id) ||
        ((resourceKind(kind) || kind === 'pool') &&
          /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(v.id) &&
          v.id.length <= 128)
      )
    )
      throw new Error(path + '/id: expected local ID');
    const id = resourceKind(kind) ? p.meta.namespace + ':' + v.id : v.id;
    const key = '@' + kind + '/' + v.id;
    if (aliases.has(key)) throw new Error(path + '/id: duplicate ' + key);
    const op = v.op === undefined ? 'create' : v.op;
    if (op !== 'create' && op !== 'edit' && op !== 'remove') throw new Error(path + '/op: unsupported');
    if (
      v.preset !== undefined &&
      (typeof v.preset !== 'string' || op !== 'create' || !['dimension', 'vegetation'].includes(kind))
    )
      throw new Error(path + '/preset: invalid');
    if (op === 'remove' && v.values !== undefined) throw new Error(path + '/values: invalid for removal');
    if (v.values !== undefined && !isRecord(v.values)) throw new Error(path + '/values: expected object');
    aliases.set(key, op === 'remove' ? '' : id);
    return { kind, id, op, values: (v.values as Obj) ?? {}, preset: v.preset as string | undefined };
  });
  function resolve(v: unknown, path: string): unknown {
    if (typeof v === 'string' && v.startsWith('@')) {
      const target = aliases.get(v);
      if (!target) throw new Error(path + ': unknown symbol ' + v);
      const field = path
        .split('/')
        .filter((k) => !/^\d+$/.test(k))
        .at(-1);
      const expected =
        field &&
        (
          {
            dimension: 'dimension',
            islandBiome: 'biome',
            oceanBiome: 'biome',
            transitionBiome: 'biome',
            biome: 'biome',
            biomes: 'biome',
            structure: 'structure',
            startPool: 'pool',
            pool: 'pool',
            fallback: 'pool',
            piece: 'piece',
          } as Record<string, Kind>
        )[field];
      if (!expected || !v.startsWith('@' + expected + '/')) throw new Error(path + ': incompatible symbol ' + v);
      return target;
    }
    if (Array.isArray(v)) return v.map((x, i) => resolve(x, path + '/' + i));
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, path + '/' + k)]));
    return v;
  }
  return result.map((o, i) => {
    const path = 'definitions/' + i + '/values';
    const values = resolve(o.values, path) as Obj;
    checkValues(o.kind, values, path);
    return { ...o, values };
  });
}

export type Decisions = Record<string, 'keep' | 'replace'>;
export interface ExchangeInput {
  text: string;
  assets: ImportEntry[];
}
export function reviewBlueprint(
  base: Project,
  input: ExchangeInput,
  bins: Binaries = {},
  decisions: Decisions = {},
) {
  if (
    !/^[a-z0-9_.-]+$/.test(base.meta.namespace) ||
    ['.', '..', 'minecraft', 'neoforge'].includes(base.meta.namespace)
  )
    throw new Error('Invalid destination namespace');
  const ops = operations(input.text, base);
  let project = structuredClone(base);
  const conflicts: string[] = [],
    changes: string[] = [],
    issues: Issue[] = [];
  const edits: Record<string, ReturnType<typeof diffValues>> = {};
  const accept = (key: string) => {
    if (decisions[key] === 'replace') return true;
    if (decisions[key] !== 'keep') conflicts.push(key);
    return false;
  };
  const entries = input.assets.filter((e) => {
    if (e.path.split('/')[1] !== base.meta.namespace)
      throw new Error(e.path + ': asset outside project namespace');
    const old = base.assets.find((a) => a.path === e.path);
    if (old?.sha256 === sha256(e.bytes) && (!old.stored || (bins[e.path] && sha256(bins[e.path]) === old.sha256)))
      return false;
    if ((old || Object.hasOwn(base.resources, e.path)) && !accept(e.path)) return false;
    changes.push((old ? 'edit ' : 'create ') + e.path);
    return true;
  });
  const imported = importEntries(project, entries, 'Portable Blueprint', 'file');
  project = imported.project;
  for (const warning of imported.warnings) issues.push({ level: 'error', path: 'assets', message: warning });
  for (const [i, o] of ops.entries()) {
    const key = o.kind + '/' + o.id;
    try {
      const old = definition(project, o.kind, o.id);
      if (o.op === 'create' && old && !accept(key)) continue;
      if (o.op !== 'create' && !old) throw new Error('ID not found: ' + key);
      if (o.op === 'create') {
        if (old) change(project, o.kind, o.id);
        project = createWorldgen(project, o.kind, o.id, o.values, o.preset);
      } else change(project, o.kind, o.id, o.op === 'edit' ? o.values : undefined);
      if (o.op !== 'remove' && o.kind !== 'biome') {
        const { id: _id, ...fields } = definition(project, o.kind, o.id)!;
        // Validate the submitted fields with their resolved defaults (legacy extensions stay intact).
        const selected = Object.fromEntries(Object.keys(o.values).map((k) => [k, fields[k]]));
        checkValues(o.kind, selected, 'definitions/' + i + '/values', true);
      }
      if (old && o.op !== 'remove') edits[key] = diffValues(old, definition(project, o.kind, o.id));
      changes.push((o.op === 'create' && old ? 'replace' : o.op) + ' ' + key);
    } catch (e) {
      issues.push({ level: 'error', path: 'definitions/' + i, message: (e as Error).message });
    }
  }
  if (!issues.some((i) => i.level === 'error')) {
    issues.push(...validateProject(project));
    const biomes = new Set(projectBiomes(project).map((b) => b.id));
    const checkBiome = (id: string, path: string) => {
      if (id.startsWith(project.meta.namespace + ':') && !biomes.has(id)) {
        const removed = ops.some((o) => o.kind === 'biome' && o.op === 'remove' && o.id === id);
        issues.push({
          level: removed ? 'error' : 'warning',
          path,
          message: 'Biome not defined in project: ' + id,
        });
      }
    };
    for (const d of project.dimensions) for (const id of dimensionReferencedIds(d).biomes) checkBiome(id, d.id);
    for (const kind of ['ore', 'vegetation', 'spawn', 'structure'] as const)
      for (const row of rows(project, kind)) {
        if (Array.isArray(row.biomes))
          for (const id of row.biomes) checkBiome(id, kind + '/' + row.id + '/biomes');
      }
    for (const path of binaryResources(project, { ...bins, ...imported.binaries }).missing)
      issues.push({ level: 'error', path, message: 'Missing or invalid asset' });
  }
  return {
    project,
    binaries: imported.binaries,
    conflicts,
    changes,
    edits,
    issues,
    dependencies: effectiveDependencies(project),
  };
}
