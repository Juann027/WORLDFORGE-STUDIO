export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type JsonObject = { [k: string]: Json };

export function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Serialização determinística de recursos Minecraft: preserva a ordem de inserção, 2 espaços, LF final. */
export function stringifyResource(v: unknown): string { return JSON.stringify(v, null, 2) + '\n'; }

/** Serialização canônica (chaves ordenadas), exceto subárvores cujo nome está em `keepOrder`. */
export function canonicalize(v: unknown, keepOrder: ReadonlySet<string> = new Set(), keyName = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => canonicalize(x, keepOrder));
  if (!isObject(v)) return v;
  if (keepOrder.has(keyName)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = canonicalize(v[k], keepOrder, k);
  return out;
}

/**
 * Mescla um recurso gerado sobre o original importado preservando campos desconhecidos.
 * Chaves do original mantêm a posição; valores gerados substituem os conhecidos; novas chaves vão ao fim.
 * Arrays são substituídos integralmente (semântica de lista do Minecraft).
 */
export function mergePreserving(original: unknown, generated: unknown): unknown {
  if (!isObject(original) || !isObject(generated)) return generated;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(original)) out[k] = k in generated ? mergePreserving(original[k], generated[k]) : original[k];
  for (const k of Object.keys(generated)) if (!(k in original)) out[k] = generated[k];
  return out;
}
