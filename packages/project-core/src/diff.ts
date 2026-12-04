import { isObject } from '@worldforge/worldgen';

export interface ValueChange { op: 'add' | 'modify' | 'remove'; path: string; before?: unknown; after?: unknown }

const KEYED: Record<string, string> = { dimensions: 'id', assets: 'path', dependencies: 'id' };

/** Diff estrutural determinístico. Listas de objetos com chave estável (dimensions/assets/dependencies) são casadas por chave. */
export function diffValues(a: unknown, b: unknown, path = '', key = ''): ValueChange[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (isObject(a) && isObject(b)) {
    const out: ValueChange[] = [];
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in b)) out.push({ op: 'remove', path: p, before: a[k] });
      else if (!(k in a)) out.push({ op: 'add', path: p, after: b[k] });
      else out.push(...diffValues(a[k], b[k], p, k));
    }
    return out;
  }
  const idKey = KEYED[key];
  if (idKey && Array.isArray(a) && Array.isArray(b)) {
    const ka = new Map(a.map((x) => [String((x as Record<string, unknown>)[idKey]), x]));
    const kb = new Map(b.map((x) => [String((x as Record<string, unknown>)[idKey]), x]));
    const out: ValueChange[] = [];
    for (const k of [...new Set([...ka.keys(), ...kb.keys()])].sort()) {
      const p = `${path}[${idKey}=${k}]`;
      if (!kb.has(k)) out.push({ op: 'remove', path: p, before: ka.get(k) });
      else if (!ka.has(k)) out.push({ op: 'add', path: p, after: kb.get(k) });
      else out.push(...diffValues(ka.get(k), kb.get(k), p));
    }
    return out;
  }
  return [{ op: 'modify', path, before: a, after: b }];
}
