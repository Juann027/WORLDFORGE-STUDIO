import { sceneDefaults } from '@worldforge/calamidade';
import { biomePath, biomeTemplate } from './biomes';
import { createDimension, parseProject } from './project';
import type { Project } from './schema';
import { SPAWN_DEFAULTS } from './mobSpawns';
import {
  ORE_DEFAULTS,
  STRUCTURE_DEFAULTS,
  STRUCTURE_SET_DEFAULTS,
  newVegetation,
  TERRAIN_PRESET_TYPES,
  VEG_KINDS,
  type TerrainPresetType,
  type VegKind,
} from '@worldforge/worldgen';
type Json = Record<string, unknown>;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const object = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
export function mergeValues(base: Json, patch: Json): Json {
  const result = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN.has(k)) throw new Error('Forbidden key');
    result[k] = object(v) ? mergeValues(object(base[k]) ? base[k] : {}, v) : v;
  }
  return result;
}
export const CREATE_KINDS = [
  'dimension',
  'biome',
  'ore',
  'vegetation',
  'spawn',
  'structure',
  'structure_set',
  'calamidade_scene',
] as const;
/** Add an existing WorldForge definition using defaults plus a small set of overrides. */
export function createWorldgen(
  project: Project,
  kind: string,
  id: string,
  values: Json = {},
  preset?: string,
): Project {
  const p = structuredClone(project);
  const ns = p.meta.namespace;
  if (!object(values) || JSON.stringify(values).length > 32 * 1024) throw new Error('Invalid overrides');
  if (kind === 'dimension' || kind === 'biome') {
    const resourceId = id.includes(':') ? id : ns + ':' + id;
    if (
      !resourceId.startsWith(ns + ':') ||
      !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(resourceId) ||
      resourceId
        .split(':')[1]
        .split('/')
        .some((x) => !x || x === '.' || x === '..')
    )
      throw new Error('Use a resource ID in the project namespace');
    if (kind === 'dimension') {
      if (p.dimensions.some((d) => d.id === resourceId)) throw new Error('Dimension already exists');
      const type = (preset ?? 'worldforge:ocean_islands') as TerrainPresetType;
      if (!TERRAIN_PRESET_TYPES.includes(type)) throw new Error('Unknown terrain preset');
      const d = createDimension(resourceId, undefined, type);
      if (d.preset.type !== 'worldforge:imported')
        d.preset.params = mergeValues(
          d.preset.params as unknown as Json,
          values,
        ) as unknown as typeof d.preset.params;
      p.dimensions.push(d);
    } else {
      const path = biomePath(resourceId);
      if (path in p.resources) throw new Error('Biome already exists');
      p.resources[path] = mergeValues(biomeTemplate(), values);
    }
  } else {
    if (
      !(kind === 'pool' && id.length <= 128 && /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(id)) &&
      !/^[a-z0-9_]{1,48}$/.test(id)
    )
      throw new Error('Use a module ID containing a-z 0-9 _');
    let module: string, list: string, defaults: Json;
    switch (kind) {
      case 'calamidade_scene':
        module = 'calamidade';
        list = 'scenes';
        defaults = sceneDefaults;
        p.modules.calamidade.enabled = true;
        break;
      case 'piece':
        module = 'structures';
        list = 'pieces';
        defaults = { role: 'room', template: '' };
        break;
      case 'pool':
        module = 'structures';
        list = 'pools';
        defaults = { elements: [], fallback: 'minecraft:empty' };
        break;
      case 'ore':
        module = 'ores';
        list = 'ores';
        defaults = ORE_DEFAULTS as unknown as Json;
        break;
      case 'vegetation': {
        module = 'vegetation';
        list = 'items';
        const veg = (preset ?? 'plant') as VegKind;
        if (!VEG_KINDS.includes(veg)) throw new Error('Unknown vegetation preset');
        defaults = newVegetation(veg, id, id) as unknown as Json;
        break;
      }
      case 'spawn':
        module = 'mob_spawns';
        list = 'rules';
        defaults = { ...SPAWN_DEFAULTS, entity: 'minecraft:pig' };
        break;
      case 'structure':
        module = 'structures';
        list = 'structures';
        defaults = { ...STRUCTURE_DEFAULTS, template: '' };
        break;
      case 'structure_set':
        module = 'structures';
        list = 'sets';
        defaults = { ...STRUCTURE_SET_DEFAULTS, structures: [] };
        break;
      default:
        throw new Error('Unknown creation kind');
    }
    const m = (p.modules[module] ?? {}) as Json;
    const items = (m[list] ?? []) as Json[];
    if (items.some((x) => x.id === id)) throw new Error('Module ID already exists');
    p.modules[module] = { ...m, [list]: [...items, { ...mergeValues({ ...defaults, name: id }, values), id }] };
  }
  return parseProject(JSON.stringify(p));
}
