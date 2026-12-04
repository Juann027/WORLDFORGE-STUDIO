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

export interface BiomeField { key: string[]; label: string; type: 'number' | 'bool' | 'color' | 'enum' | 'string' | 'int'; group?: 'clima' | 'cores' | 'som' | 'partículas'; optional?: boolean; min?: number; max?: number; options?: string[]; tip?: string }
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
  // 1.3: som, música e partículas ambiente (campos do codec BiomeSpecialEffects 1.21.1; ausentes = sem efeito)
  { key: ['effects', 'ambient_sound'], label: 'Som ambiente (loop)', type: 'string', optional: true, group: 'som', tip: 'SoundEvent, ex.: minecraft:ambient.warped_forest.loop' },
  { key: ['effects', 'mood_sound', 'sound'], label: 'Mood: som', type: 'string', optional: true, group: 'som' },
  { key: ['effects', 'mood_sound', 'tick_delay'], label: 'Mood: atraso (ticks)', type: 'int', optional: true, group: 'som', min: 0, max: 24000 },
  { key: ['effects', 'mood_sound', 'block_search_extent'], label: 'Mood: alcance', type: 'int', optional: true, group: 'som', min: 0, max: 32 },
  { key: ['effects', 'mood_sound', 'offset'], label: 'Mood: offset', type: 'number', optional: true, group: 'som', min: 0, max: 8 },
  { key: ['effects', 'additions_sound', 'sound'], label: 'Adições: som', type: 'string', optional: true, group: 'som' },
  { key: ['effects', 'additions_sound', 'tick_chance'], label: 'Adições: chance/tick', type: 'number', optional: true, group: 'som', min: 0, max: 1 },
  { key: ['effects', 'music', 'sound'], label: 'Música', type: 'string', optional: true, group: 'som', tip: 'ex.: minecraft:music.end' },
  { key: ['effects', 'music', 'min_delay'], label: 'Música: atraso mín.', type: 'int', optional: true, group: 'som', min: 0, max: 48000 },
  { key: ['effects', 'music', 'max_delay'], label: 'Música: atraso máx.', type: 'int', optional: true, group: 'som', min: 0, max: 48000 },
  { key: ['effects', 'music', 'replace_current_music'], label: 'Música: substitui a atual', type: 'bool', optional: true, group: 'som' },
  { key: ['effects', 'particle', 'options', 'type'], label: 'Partícula: tipo', type: 'string', optional: true, group: 'partículas', tip: 'ParticleType, ex.: minecraft:white_ash; opções extras no JSON avançado.' },
  { key: ['effects', 'particle', 'probability'], label: 'Partícula: probabilidade', type: 'number', optional: true, group: 'partículas', min: 0, max: 0.1 },
];

/** Categorias de spawn (MobCategory 1.21.1). */
export const SPAWN_CATEGORIES = ['monster', 'creature', 'ambient', 'axolotls', 'underground_water_creature', 'water_creature', 'water_ambient', 'misc'] as const;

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
  if (Array.isArray(b.features) && b.features.length > 11) out.push({ level: 'warning', path: `resources["${path}"].features`, message: 'Mais de 11 etapas: features excedentes são ignoradas.' });
  const music = isObject(b.effects) && isObject(b.effects.music) ? b.effects.music : null;
  if (music && Number(music.min_delay) > Number(music.max_delay)) err('effects.music', 'min_delay > max_delay.');
  const particle = isObject(b.effects) && isObject(b.effects.particle) ? b.effects.particle : null;
  if (particle && !(isObject(particle.options) && typeof particle.options.type === 'string')) err('effects.particle.options.type', 'Partícula sem tipo.');
  for (const k of ['music', 'additions_sound']) { const x = isObject(b.effects) ? b.effects[k] : undefined; if (isObject(x) && typeof x.sound !== 'string') err(`effects.${k}.sound`, 'Som obrigatório.'); }
  if (particle && !(Number(particle.probability) >= 0 && Number(particle.probability) <= 1)) err('effects.particle.probability', 'Probabilidade 0..1.');
  if (isObject(b.spawners)) for (const [cat, list] of Object.entries(b.spawners)) if (Array.isArray(list)) list.forEach((e, i) => {
    if (!isObject(e) || typeof e.type !== 'string') err(`spawners.${cat}[${i}]`, 'Entrada sem type.');
    else if (!(Number(e.weight) >= 0) || !(Number(e.minCount) >= 1) || !(Number(e.maxCount) >= Number(e.minCount))) err(`spawners.${cat}[${i}]`, 'weight ≥ 0 e 1 ≤ minCount ≤ maxCount.');
  });
  return out;
}
