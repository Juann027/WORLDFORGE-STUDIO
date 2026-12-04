import { isObject, isValidRL, parseRL } from '@worldforge/worldgen';
import type { Issue, Project } from './schema';

/** Recursos de bioma vivem em `project.resources` (JSON 1.21.1 verbatim): edição campo a campo preserva features, spawns e campos desconhecidos. */
export const biomePath = (id: string) => { const { namespace, path } = parseRL(id); return `data/${namespace}/worldgen/biome/${path}.json`; };
export const biomeIdOfPath = (path: string): string | null => {
  const m = /^data\/([a-z0-9_.-]+)\/worldgen\/biome\/([a-z0-9_./-]+)\.json$/.exec(path);
  return m ? `${m[1]}:${m[2]}` : null;
};
export const projectBiomes = (p: Project): { id: string; path: string; json: Record<string, unknown> }[] =>
  Object.entries(p.resources).flatMap(([path, json]) => { const id = biomeIdOfPath(path); return id && isObject(json) ? [{ id, path, json: json as Record<string, unknown> }] : []; }).sort((a, b) => (a.id < b.id ? -1 : 1));

/** Bioma mínimo válido no 1.21.1: sem features/spawns (adicionáveis por JSON; editores completos em etapa futura). */
export function biomeTemplate(): Record<string, unknown> {
  return {
    has_precipitation: true,
    temperature: 0.8,
    downfall: 0.4,
    effects: {
      fog_color: 12638463, sky_color: 7907327, water_color: 4159204, water_fog_color: 329011,
      mood_sound: { sound: 'minecraft:ambient.cave', tick_delay: 6000, block_search_extent: 8, offset: 2.0 },
    },
    spawners: {},
    spawn_costs: {},
    carvers: {},
    features: [],
  };
}

export interface BiomeField { key: string[]; label: string; type: 'number' | 'bool' | 'color' | 'enum'; optional?: boolean; min?: number; max?: number; options?: string[]; tip?: string }
export const BIOME_FIELDS: BiomeField[] = [
  { key: ['temperature'], label: 'Temperatura', type: 'number', min: -2, max: 2, tip: 'Afeta neve/gelo, cor de grama/folhagem e mobs. >0.95 seco/quente, <0.15 neva.' },
  { key: ['downfall'], label: 'Precipitação (downfall)', type: 'number', min: 0, max: 1 },
  { key: ['has_precipitation'], label: 'Tem chuva/neve', type: 'bool' },
  { key: ['temperature_modifier'], label: 'Modificador de temperatura', type: 'enum', optional: true, options: ['none', 'frozen'] },
  { key: ['effects', 'sky_color'], label: 'Céu', type: 'color' },
  { key: ['effects', 'fog_color'], label: 'Neblina', type: 'color' },
  { key: ['effects', 'water_color'], label: 'Água', type: 'color' },
  { key: ['effects', 'water_fog_color'], label: 'Neblina da água', type: 'color' },
  { key: ['effects', 'grass_color'], label: 'Grama (opcional)', type: 'color', optional: true, tip: 'Vazio = cor calculada por temperatura/precipitação.' },
  { key: ['effects', 'foliage_color'], label: 'Folhagem (opcional)', type: 'color', optional: true },
  { key: ['effects', 'grass_color_modifier'], label: 'Modificador da grama', type: 'enum', optional: true, options: ['none', 'dark_forest', 'swamp'] },
];

export function getPath(o: unknown, key: string[]): unknown {
  let v = o;
  for (const k of key) { if (!isObject(v)) return undefined; v = (v as Record<string, unknown>)[k]; }
  return v;
}
/** Cópia com `key` = value (undefined remove). Ordem e demais campos preservados. */
export function setPath<T>(o: T, key: string[], value: unknown): T {
  if (!key.length) return value as T;
  const src = (isObject(o) ? o : {}) as Record<string, unknown>;
  const [k, ...rest] = key;
  const out: Record<string, unknown> = { ...src };
  const next = rest.length ? setPath(src[k], rest, value) : value;
  if (next === undefined) delete out[k]; else out[k] = next;
  return out as T;
}

export const colorToHex = (n: unknown) => (typeof n === 'number' ? `#${(n & 0xffffff).toString(16).padStart(6, '0')}` : '');
export const hexToColor = (h: string) => parseInt(h.replace('#', ''), 16);

/** Cria (ou duplica a partir de `from`) um bioma do projeto. */
export function addBiome(p: Project, id: string, from?: unknown): Project {
  if (!isValidRL(id)) throw new Error(`ID de bioma inválido: ${id}`);
  const path = biomePath(id);
  if (path in p.resources) throw new Error(`Bioma já existe: ${id}`);
  return { ...p, resources: { ...p.resources, [path]: from === undefined ? biomeTemplate() : structuredClone(from) } };
}

/** Checagem leve dos campos que o codec do 1.21.1 exige (a validação definitiva é o RegistryDataLoader no Bridge). */
export function validateBiome(path: string, b: unknown): Issue[] {
  const out: Issue[] = [];
  const err = (f: string, m: string) => out.push({ level: 'error', path: `resources["${path}"].${f}`, message: m });
  if (!isObject(b)) { err('', 'Bioma deve ser um objeto.'); return out; }
  if (typeof b.temperature !== 'number') err('temperature', 'Obrigatório (número).');
  if (typeof b.downfall !== 'number') err('downfall', 'Obrigatório (número).');
  if (typeof b.has_precipitation !== 'boolean') err('has_precipitation', 'Obrigatório (booleano).');
  if (!isObject(b.effects)) err('effects', 'Obrigatório.');
  else for (const k of ['fog_color', 'sky_color', 'water_color', 'water_fog_color']) if (!Number.isInteger(b.effects[k])) err(`effects.${k}`, 'Cor obrigatória (inteiro RGB).');
  for (const k of ['carvers', 'spawners', 'spawn_costs']) if (b[k] !== undefined && !isObject(b[k])) err(k, 'Deve ser objeto.');
  if (b.features !== undefined && !Array.isArray(b.features)) err('features', 'Deve ser lista.');
  return out;
}
