import { sceneDefaults, sceneProperties } from '@worldforge/calamidade';
import Ajv, { type AnySchemaObject } from 'ajv';
import {
  DIMENSION_TYPE_FIELDS,
  ORE_DEFAULTS,
  STRUCTURE_DEFAULTS,
  STRUCTURE_SET_DEFAULTS,
  TERRAIN_PRESETS,
  VEG_KINDS,
  newVegetation,
} from '@worldforge/worldgen';
import fields from './blueprint-fields.json';
import { BIOME_FIELDS, biomeTemplate } from './biomes';
import { SPAWN_DEFAULTS } from './mobSpawns';
import { CREATE_KINDS } from './worldgenCreation';

export const portableKinds = [...CREATE_KINDS, 'piece', 'pool'] as const;
export type Kind = (typeof portableKinds)[number];
type Schema = AnySchemaObject;
const object = (properties: Record<string, Schema>): Schema => ({
  type: 'object',
  properties,
  additionalProperties: false,
});
const string = { type: 'string' };
const number = { type: 'number' };
const rgb = { type: 'integer', minimum: 0, maximum: 0xffffff };
const light = { type: 'integer', minimum: 0, maximum: 15 };
const dimensionType = object(
  Object.fromEntries(
    DIMENSION_TYPE_FIELDS.filter((f) => !['min_y', 'height'].includes(f.key)).map((f) => [
      f.key,
      f.type === 'light'
        ? {
            anyOf: [
              light,
              {
                ...object({ type: { const: 'minecraft:uniform' }, min_inclusive: light, max_inclusive: light }),
                required: ['type', 'min_inclusive', 'max_inclusive'],
              },
            ],
          }
        : {
            type: (
              {
                bool: 'boolean',
                int: 'integer',
                long: 'integer',
                rl: 'string',
                tag: 'string',
                number: 'number',
              } as const
            )[f.type],
            minimum: f.min,
            maximum: f.max,
          },
    ]),
  ),
);
const biome = object({
  temperature: { ...number, minimum: -2, maximum: 2 },
  downfall: { ...number, minimum: 0, maximum: 1 },
  has_precipitation: { type: 'boolean' },
  temperature_modifier: { enum: ['none', 'frozen'] },
  effects: object({
    ...Object.fromEntries(BIOME_FIELDS.filter((f) => f.type === 'color').map((f) => [f.key[1], rgb])),
    grass_color_modifier: { enum: ['none', 'dark_forest', 'swamp'] },
    mood_sound: object({ sound: string, tick_delay: number, block_search_extent: number, offset: number }),
    // 1.3: som, música e partículas (opções da partícula = JSON nativo do ParticleType)
    ambient_sound: string,
    additions_sound: object({ sound: string, tick_chance: { ...number, minimum: 0, maximum: 1 } }),
    music: object({ sound: string, min_delay: number, max_delay: number, replace_current_music: { type: 'boolean' } }),
    particle: object({ options: { type: 'object', required: ['type'] }, probability: { ...number, minimum: 0, maximum: 1 } }),
  }),
  features: { type: 'array', maxItems: 11, items: { type: 'array', maxItems: 128, items: string } },
  carvers: object({ air: { type: 'array', maxItems: 64, items: string }, liquid: { type: 'array', maxItems: 64, items: string } }),
  spawn_costs: { type: 'object' },
});
export const valueSchemas: Record<Kind, Schema> = { ...structuredClone(fields), biome, calamidade_scene: object(sceneProperties) };
valueSchemas.dimension.properties.dimensionType = dimensionType;
const ranges: Record<string, [number, number]> = {
  islandScale: [16, 8192],
  islandThreshold: [-1, 1],
  islandHeight: [0, 512],
  baseHeight: [-512, 512],
  subsurfaceDepth: [0, 32],
  caveScale: [8, 1024],
  caveThreshold: [0.005, 0.5],
  climateScale: [64, 16384],
  transitionWidth: [0, 0.5],
};
for (const [k, [minimum, maximum]] of Object.entries(ranges))
  Object.assign(valueSchemas.dimension.properties[k], { minimum, maximum });
Object.assign(valueSchemas.dimension.properties.height, { minimum: 16, maximum: 4064, multipleOf: 16 });
Object.assign(valueSchemas.dimension.properties.minY, { minimum: -2032, maximum: 2016, multipleOf: 16 });
Object.assign(valueSchemas.ore.properties.size, { type: 'integer', minimum: 0, maximum: 64 });
Object.assign(valueSchemas.ore.properties.count, { type: 'integer', minimum: 0, maximum: 256 });
for (const schema of Object.values(valueSchemas)) {
  delete schema.required;
  delete schema.properties.id;
}
export const defaults: Record<Kind, unknown> = {
  dimension: {
    basePreset: 'worldforge:ocean_islands',
    base: TERRAIN_PRESETS['worldforge:ocean_islands'].defaults,
    presets: Object.fromEntries(
      Object.entries(TERRAIN_PRESETS).map(([id, p]) => [
        id,
        Object.fromEntries(
          Object.entries(p.defaults).filter(
            ([key, v]) =>
              JSON.stringify(v) !==
              JSON.stringify(TERRAIN_PRESETS['worldforge:ocean_islands'].defaults[key as keyof typeof p.defaults]),
          ),
        ),
      ]),
    ),
  },
  calamidade_scene: sceneDefaults,
  biome: biomeTemplate(),
  ore: ORE_DEFAULTS,
  vegetation: Object.fromEntries(VEG_KINDS.map((k) => [k, newVegetation(k, 'example', 'example')])),
  spawn: { ...SPAWN_DEFAULTS, entity: 'minecraft:pig' },
  structure: { ...STRUCTURE_DEFAULTS, template: '' },
  structure_set: { ...STRUCTURE_SET_DEFAULTS, structures: [] },
  piece: { role: 'room', template: '' },
  pool: { elements: [], fallback: 'minecraft:empty' },
};
// Overrides of existing objects merge recursively. Items in replacement arrays must be complete.
function partial(s: Schema): Schema {
  if (s.type === 'object') {
    const { required: _required, ...rest } = s;
    return {
      ...rest,
      properties: Object.fromEntries(
        Object.entries(s.properties ?? {}).map(([k, v]) => [k, partial(v as Schema)]),
      ),
    };
  }
  return s.anyOf ? { ...s, anyOf: s.anyOf.map(partial) } : s;
}
export const overrideSchemas = Object.fromEntries(
  portableKinds.map((k) => [k, partial(valueSchemas[k])]),
) as Record<Kind, Schema>;
const ajv = new Ajv({ strict: false, ownProperties: true });
export function checkValues(kind: Kind, values: unknown, path: string, complete = false) {
  const schema = (complete ? valueSchemas : overrideSchemas)[kind];
  if (!ajv.validate(schema, values)) {
    const e = ajv.errors![0];
    throw new Error(
      path +
        e.instancePath +
        '/' +
        (e.params.additionalProperty ?? e.params.missingProperty ?? '') +
        ' ' +
        e.message,
    );
  }
}
