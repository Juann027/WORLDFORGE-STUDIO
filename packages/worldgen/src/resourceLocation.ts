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
