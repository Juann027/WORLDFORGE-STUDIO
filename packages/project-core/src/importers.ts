import { gunzipBytes, isValidRL, summarizeStructureNbt } from '@worldforge/worldgen';
import { sha256 } from './sha256';
import { recordBaseline, registerImportedDimensions, resourceSha, worldgenKindOf } from './worldgenImport';
import type { AssetEntry, AssetKind, AssetOrigin, Dependency, Project } from './schema';

export interface ImportEntry { path: string; bytes: Uint8Array }
export interface ImportReport {
  project: Project;
  /** Binários que o chamador deve guardar em <projeto>/assets/<path>. */
  binaries: Record<string, Uint8Array>;
  added: number;
  resources: number;
  ignored: string[];
  warnings: string[];
  origin: AssetOrigin;
  /** Dimensões importadas registradas como "imported" (sem conversão para preset). */
  dimensions: string[];
  /** Recursos de worldgen reconhecidos (dimension, dimension_type, worldgen/*). */
  worldgen: number;
}

/**
 * Normaliza caminhos de pastas de código-fonte e ZIPs com pasta raiz:
 * "src/main/resources/data/x/..." e "meu_pack/data/x/..." → "data/x/...".
 */
export function normalizeImportPath(raw: string): string {
  // 1.21 renomeou data/<ns>/structures → structure.
  const path = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/(^|\/)(data\/[a-z0-9_.-]+\/)structures\/(.+\.nbt)$/, '$1$2structure/$3');
  if (/^(assets|data)\//.test(path) || path.startsWith('META-INF/') || path === 'pack.mcmeta') return path;
  const m = /(?:^|\/)((?:assets|data)\/[a-z0-9_.-]+\/.*)$/.exec(path);
  if (m) return m[1];
  const meta = /(?:^|\/)(META-INF\/(?:neoforge\.)?mods\.toml|pack\.mcmeta)$/.exec(path);
  return meta ? meta[1] : path;
}

const MAX_STORED_PNG = 256 * 1024;
/** Structure NBT do usuário guardado como binário (mesmo limite de MAX_STRUCTURE_NBT). */
const MAX_STORED_NBT = 1024 * 1024;
const MAX_ENTRIES = 20000;
const FUTURE = { '.nbt': 'nbt', '.schem': 'schem', '.bbmodel': 'bbmodel' } as const;

export function blockIdFromPath(path: string): string | undefined {
  const m = /^assets\/([a-z0-9_.-]+)\/(textures\/block|models\/block|blockstates)\/([a-z0-9_.-]+)\.(?:png|json)$/.exec(path);
  if (!m) return undefined;
  // Texturas de faces (oak_log_top) associam ao bloco base; é heurística visual, editável no inspector.
  const name = m[2] === 'textures/block' ? m[3].replace(/_(top|side|bottom|front|end)$/, '') : m[3];
  const id = `${m[1]}:${name}`;
  return isValidRL(id) ? id : undefined;
}

function kindOf(path: string): AssetKind {
  if (path.endsWith('.png')) return 'texture';
  if (/^assets\/[^/]+\/blockstates\//.test(path)) return 'blockstate';
  if (/^assets\/[^/]+\/models\//.test(path)) return 'model';
  for (const [ext, k] of Object.entries(FUTURE)) if (path.endsWith(ext)) return k;
  if (path.startsWith('data/')) return 'data';
  if (path.endsWith('.json')) return 'json';
  return 'other';
}

/** Detecta o JAR/ZIP do próprio Minecraft (assets vanilla que nunca podem ser redistribuídos). */
function looksVanilla(entries: ImportEntry[]): boolean {
  return entries.some((e) => e.path === 'version.json' || e.path === 'net/minecraft/client/Minecraft.class');
}

function parseModsToml(text: string): { modId?: string; version?: string } {
  const sec = text.split(/\[\[mods\]\]/)[1] ?? '';
  return { modId: /modId\s*=\s*"([^"]+)"/.exec(sec)?.[1], version: /version\s*=\s*"([^"]+)"/.exec(sec)?.[1] };
}

const dec = new TextDecoder();

/**
 * Importa entradas de PNG/JSON/ZIP/JAR como DADOS. Nunca carrega nem executa classes:
 * .class, scripts e binários desconhecidos são apenas listados como ignorados.
 */
export function importEntries(project: Project, entries: ImportEntry[], source: string, hint: 'file' | 'zip' | 'jar' | 'folder'): ImportReport {
  const p = structuredClone(project);
  const binaries: Record<string, Uint8Array> = {};
  const ignored: string[] = [], warnings: string[] = [];
  let added = 0, resources = 0;
    entries = entries.map((e) => ({ ...e, path: normalizeImportPath(e.path) }));
  // Pasta de código-fonte de mod (src/main/resources) = conteúdo do próprio usuário, editável como datapack.
  let origin: AssetOrigin = hint === 'jar' ? 'mod-jar' : hint === 'zip' || hint === 'folder' ? (entries.some((e) => e.path.startsWith('data/')) ? 'datapack' : 'resource-pack') : 'user';
  let worldgen = 0;
  if (looksVanilla(entries)) { origin = 'vanilla-installation'; warnings.push('Arquivo do Minecraft vanilla: indexado só para referência local; nunca exportado.'); }
  if (entries.length > MAX_ENTRIES) { warnings.push(`Mais de ${MAX_ENTRIES} entradas; excedentes ignoradas.`); entries = entries.slice(0, MAX_ENTRIES); }
  let modId: string | undefined;
  const toml = entries.find((e) => e.path === 'META-INF/neoforge.mods.toml' || e.path === 'META-INF/mods.toml');
  if (hint === 'folder' && toml) origin = 'datapack';
  if (toml) {
    const info = parseModsToml(dec.decode(toml.bytes));
    modId = info.modId;
    if (modId && !p.dependencies.some((d) => d.id === modId)) {
      const dep: Dependency = { id: modId, kind: 'mod', versionRange: info.version && !info.version.includes('$') ? `[${info.version},)` : '*', required: false, reason: `assets importados de ${source}` };
      p.dependencies.push(dep);
    }
  }
  const byPath = new Map(p.assets.map((a, i) => [a.path, i]));
  for (const e of entries) {
    const path = e.path;
    if (path.endsWith('/') || e.bytes.length === 0) continue;
    if (!/^(assets|data)\/[a-z0-9_.-]+\//.test(path) && path !== 'pack.mcmeta' && !path.startsWith('META-INF/')) { ignored.push(path); continue; }
    if (path.startsWith('META-INF/') || path === 'pack.mcmeta') continue;
    const kind = kindOf(path);
    if (kind === 'other') { ignored.push(path); continue; }
    if (kind === 'schem' || kind === 'bbmodel') warnings.push(`${path}: ${kind.toUpperCase()} indexado; edição suportada futuramente.`);
    const entry: AssetEntry = { path, kind, origin, source, sha256: sha256(e.bytes), size: e.bytes.length, stored: false };
    if (modId) entry.modId = modId;
    const block = blockIdFromPath(path);
    if (block) entry.blockId = block;
    if (kind === 'texture' && e.bytes.length <= MAX_STORED_PNG) { binaries[path] = e.bytes; entry.stored = true; }
    // Structure NBT do usuário: bytes guardados intactos (exportados só se uma estrutura ativa o usar). De JAR/vanilla: só índice.
    if (kind === 'nbt' && /^data\/[a-z0-9_.-]+\/structure\/[a-z0-9_./-]+\.nbt$/.test(path) && EXPORTABLE_ORIGINS.has(origin)) {
      if (e.bytes.length > MAX_STORED_NBT) warnings.push(`${path}: NBT acima de ${MAX_STORED_NBT / 1024} KiB, só indexado.`);
      else if (!(e.bytes[0] === 0x1f && e.bytes[1] === 0x8b)) warnings.push(`${path}: não é Structure NBT (gzip), só indexado.`);
      else {
        binaries[path] = e.bytes; entry.stored = true;
        try { entry.structure = summarizeStructureNbt(gunzipBytes(e.bytes)); } catch (err) { warnings.push(`${path}: NBT ilegível (${(err as Error).message})`); }
      }
    }
    // JSON de datapack/pacote do usuário vira recurso editável preservado; JSON de JAR/vanilla fica só indexado.
    // Worldgen de JAR de mod também vira recurso editável, marcado com a origem: só é exportado se modificado (override).
    const wg = path.endsWith('.json') ? worldgenKindOf(path) : null;
    if (path.endsWith('.json') && (origin === 'user' || origin === 'datapack' || origin === 'resource-pack' || (origin === 'mod-jar' && wg))) {
      try {
        const text = dec.decode(e.bytes);
        const json = JSON.parse(text);
        p.resources[path] = json; resources++;
        // 1.3: original (texto exato) de todo JSON de dados importado → procedência, diff, reversão e export byte a byte.
        if (path.startsWith('data/')) recordBaseline(p, path, text, json, source, origin);
        if (wg) worldgen++;
        if (origin === 'mod-jar') (p.resourceOrigins ??= {})[path] = { origin, source, ...(modId ? { modId } : {}), sha256: resourceSha(json) };
        else if (p.resourceOrigins?.[path]) delete p.resourceOrigins[path];
      } catch { warnings.push(`${path}: JSON inválido, ignorado.`); continue; }
    }
    const i = byPath.get(path);
    if (i === undefined) { byPath.set(path, p.assets.length); p.assets.push(entry); } else p.assets[i] = { ...p.assets[i], ...entry };
    added++;
  }
  p.assets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const dimensions = registerImportedDimensions(p);
  if (dimensions.length) warnings.push(`Dimensões importadas como JSON preservado (não convertidas): ${dimensions.join(', ')}`);
  return { project: p, binaries, added, resources, ignored, warnings, origin, dimensions, worldgen };
}

/** Assets com blockId declarado mas ausente do registry real (somente visual). */
export function unregisteredBlocks(p: Project, registeredBlocks: ReadonlySet<string>): string[] {
  return [...new Set(p.assets.map((a) => a.blockId).filter((b): b is string => !!b && !registeredBlocks.has(b)))].sort();
}

export const EXPORTABLE_ORIGINS: ReadonlySet<AssetOrigin> = new Set(['user', 'resource-pack', 'datapack']);
