// ResourceLocation estável no formato do Minecraft 1.21.1: namespace:path.
const NS = /^[a-z0-9_.-]+$/;
const PATH = /^[a-z0-9_./-]+$/;

export interface ResourceLocation { namespace: string; path: string }

export function isValidNamespace(ns: string): boolean { return NS.test(ns); }

export function parseRL(id: string, defaultNs = 'minecraft'): ResourceLocation {
  const i = id.indexOf(':');
  const namespace = i < 0 ? defaultNs : id.slice(0, i);
  const path = i < 0 ? id : id.slice(i + 1);
  if (!NS.test(namespace) || !PATH.test(path)) throw new Error(`ResourceLocation inválida: "${id}"`);
  return { namespace, path };
}

export function isValidRL(id: string): boolean {
  try { parseRL(id); return id.includes(':'); } catch { return false; }
}

export function rlToString(rl: ResourceLocation): string { return `${rl.namespace}:${rl.path}`; }

/** Caminho de recurso de dados: data/<ns>/<registryDir>/<path>.json */
export function dataPath(id: string, registryDir: string): string {
  const rl = parseRL(id);
  return `data/${rl.namespace}/${registryDir}/${rl.path}.json`;
}

/** Normaliza IDs digitados sem namespace ("stone" -> "minecraft:stone"). */
export function normalizeRL(id: string, defaultNs = 'minecraft'): string {
  return rlToString(parseRL(id.trim(), defaultNs));
}

/** Blockstate textual "ns:id[k=v,...]" (sintaxe do Minecraft). Propriedades são preservadas no export. */
export interface BlockStateRef { id: string; properties?: Record<string, string> }
const PROP = /^[a-z0-9_]+$/;

export function parseBlockState(s: string): BlockStateRef {
  const t = s.trim();
  const b = t.indexOf('[');
  if (b < 0) return { id: t };
  if (!t.endsWith(']')) throw new Error(`Blockstate inválido: "${s}"`);
  const properties: Record<string, string> = {};
  for (const kv of t.slice(b + 1, -1).split(',').filter(Boolean)) {
    const [k, v, ...rest] = kv.split('=').map((x) => x.trim());
    if (rest.length || !k || !v || !PROP.test(k) || !PROP.test(v)) throw new Error(`Propriedade inválida em "${s}"`);
    properties[k] = v;
  }
  return Object.keys(properties).length ? { id: t.slice(0, b), properties } : { id: t.slice(0, b) };
}

/** ID do bloco sem propriedades ("" se inválido). */
export function blockIdOf(s: string): string { try { return parseBlockState(s).id; } catch { return ''; } }

export function isValidBlockState(s: string): boolean {
  try { return isValidRL(parseBlockState(s).id); } catch { return false; }
}

/** Normaliza namespace e ordena propriedades ("stone" -> "minecraft:stone"). */
export function normalizeBlockState(s: string, defaultNs = 'minecraft'): string {
  const r = parseBlockState(s);
  const id = normalizeRL(r.id, defaultNs);
  const props = r.properties ? Object.entries(r.properties).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`) : [];
  return props.length ? `${id}[${props.join(',')}]` : id;
}
