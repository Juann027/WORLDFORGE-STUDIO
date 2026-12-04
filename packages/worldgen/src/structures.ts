import { isValidRL, parseRL } from './resourceLocation';
import { readJigsaws, type AssemblyDef, type JigsawConnector, type PieceDef, type PoolDef } from './assembly';

/**
 * Estruturas = mecanismos nativos 1.21.1: template NBT (data/<ns>/structure/*.nbt) → template_pool de peça única →
 * structure `minecraft:jigsaw` (size 1: o 1.21.1 só adiciona peças com size > 0; sem blocos jigsaw no template = peça única)
 * → structure_set `minecraft:random_spread`. Sem cidades/dungeons compostas: um template por estrutura.
 */
export const TERRAIN_ADAPTATIONS = ['none', 'beard_thin', 'beard_box', 'bury', 'encapsulate'] as const;
export type TerrainAdaptation = (typeof TERRAIN_ADAPTATIONS)[number];
export const STRUCTURE_STEPS = ['raw_generation', 'lakes', 'local_modifications', 'underground_structures', 'surface_structures', 'strongholds', 'underground_ores', 'underground_decoration', 'fluid_springs', 'vegetal_decoration', 'top_layer_modification'] as const;
export type StructureStep = (typeof STRUCTURE_STEPS)[number];
/** surface = WORLD_SURFACE_WG, ocean_floor = OCEAN_FLOOR_WG (y = deslocamento); absolute = Y fixo. */
export type StructureVertical = 'surface' | 'ocean_floor' | 'absolute';

export interface StructureDef {
  /** ID estável (a-z 0-9 _): nomeia <ns>:<id> em structure e template_pool. */
  id: string;
  name: string;
  enabled: boolean;
  /** Template: ResourceLocation de data/<ns>/structure/<path>.nbt (importado no projeto ou existente em vanilla/mod). */
  template: string;
  /** Reutilizar structure registrada (vanilla/mod): nada é gerado, só entra nos conjuntos. */
  reuse?: string;
  biomes: string[];
  step: StructureStep;
  terrainAdaptation: TerrainAdaptation;
  vertical: StructureVertical;
  y: number;
  projection: 'rigid' | 'terrain_matching';
  /** 0.8.1: composição modular — start_pool/size/max_distance em vez do pool de peça única (template ignorado). */
  assembly?: AssemblyDef;
}

/** Entrada de conjunto: `structure` = id de StructureDef do projeto ou ResourceLocation de structure existente. */
export interface StructureSetEntry { structure: string; weight: number }
export interface StructureSetDef {
  id: string;
  name: string;
  enabled: boolean;
  structures: StructureSetEntry[];
  /** Tamanho da região em chunks (1 tentativa por região). */
  spacing: number;
  /** Distância mínima em chunks entre tentativas (< spacing). */
  separation: number;
  salt: number;
  /** 0..1: fração das tentativas mantida (frequency_reduction_method default). */
  frequency: number;
  spreadType: 'linear' | 'triangular';
}

export interface StructuresModule { structures: StructureDef[]; sets: StructureSetDef[]; /** 0.8.1 */ pieces?: PieceDef[]; pools?: PoolDef[]; [k: string]: unknown }

export const STRUCTURE_DEFAULTS: Omit<StructureDef, 'id' | 'name' | 'template'> = {
  enabled: true, biomes: [], step: 'surface_structures', terrainAdaptation: 'beard_thin', vertical: 'surface', y: 0, projection: 'rigid',
};
export const STRUCTURE_SET_DEFAULTS: Omit<StructureSetDef, 'id' | 'name' | 'structures'> = { enabled: true, spacing: 24, separation: 8, salt: 0, frequency: 1, spreadType: 'linear' };

export function newStructureId(taken: readonly { id: string }[], base = 'structure'): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'structure';
  let id = clean, n = 2;
  while (taken.some((o) => o.id === id)) id = `${clean}_${n++}`;
  return id;
}

/** Salt determinístico a partir do id (estável entre sessões; editável). */
export function defaultSalt(ns: string, id: string): number {
  let h = 0x811c9dc5;
  for (const c of `${ns}:${id}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h & 0x3fffffff;
}

export const templatePath = (rl: string) => { const { namespace, path } = parseRL(rl); return `data/${namespace}/structure/${path}.nbt`; };
export const templateIdOfPath = (path: string): string | null => { const m = /^data\/([a-z0-9_.-]+)\/structure\/([a-z0-9_./-]+)\.nbt$/.exec(path); return m ? `${m[1]}:${m[2]}` : null; };
export const structureRL = (ns: string, s: StructureDef) => s.reuse || `${ns}:${s.id}`;
/** Resolve a entrada do conjunto: id local → <ns>:<id> (ou reuse), senão a própria ResourceLocation. */
export function setEntryRL(ns: string, defs: readonly StructureDef[], entry: string): string {
  const d = defs.find((s) => s.id === entry);
  return d ? structureRL(ns, d) : entry;
}

export interface StructureIssue { field: string; message: string }
export function validateStructureDef(s: StructureDef): StructureIssue[] {
  const out: StructureIssue[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  if (!/^[a-z0-9_]{1,48}$/.test(s.id)) e('id', `ID inválido "${s.id}" (a-z 0-9 _).`);
  if (s.reuse !== undefined && s.reuse !== '') { if (!isValidRL(s.reuse)) e('reuse', `structure inválida: "${s.reuse}"`); return out; }
  if (!s.assembly && !isValidRL(s.template)) e('template', `Template inválido: "${s.template}"`);
  if (!(STRUCTURE_STEPS as readonly string[]).includes(s.step)) e('step', `Etapa inválida: ${s.step}`);
  if (!(TERRAIN_ADAPTATIONS as readonly string[]).includes(s.terrainAdaptation)) e('terrainAdaptation', `Adaptação inválida: ${s.terrainAdaptation}`);
  if (!Number.isInteger(s.y) || Math.abs(s.y) > 2032) e('y', 'Y inteiro em -2032..2032.');
  s.biomes.forEach((b) => { if (!isValidRL(b)) e('biomes', `Bioma inválido: "${b}"`); });
  return out;
}

export function validateStructureSet(t: StructureSetDef): StructureIssue[] {
  const out: StructureIssue[] = [];
  const e = (field: string, message: string) => out.push({ field, message });
  if (!/^[a-z0-9_]{1,48}$/.test(t.id)) e('id', `ID inválido "${t.id}" (a-z 0-9 _).`);
  if (!t.structures.length) e('structures', 'Conjunto vazio.');
  t.structures.forEach((x, i) => {
    if (!x.structure.includes(':') ? !/^[a-z0-9_]+$/.test(x.structure) : !isValidRL(x.structure)) e(`structures[${i}]`, `Estrutura inválida: "${x.structure}"`);
    if (!Number.isInteger(x.weight) || x.weight < 1) e(`structures[${i}].weight`, 'Peso inteiro ≥ 1.');
  });
  if (!Number.isInteger(t.spacing) || t.spacing < 1 || t.spacing > 4096) e('spacing', 'Spacing 1..4096 chunks.');
  if (!Number.isInteger(t.separation) || t.separation < 0 || t.separation >= t.spacing) e('separation', 'Separation inteiro, 0 ≤ separation < spacing.');
  if (!Number.isInteger(t.salt) || t.salt < 0 || t.salt > 0x7fffffff) e('salt', 'Salt inteiro não negativo.');
  if (!(t.frequency > 0 && t.frequency <= 1)) e('frequency', 'Frequência em (0, 1].');
  return out;
}

/** template_pool de peça única + structure jigsaw (vazio se reutiliza structure existente). */
export function generateStructure(ns: string, s: StructureDef): Record<string, unknown> {
  if (s.reuse) return {};
  if (s.assembly) {
    const a = s.assembly, start = a.startPool.includes(':') ? a.startPool : `${ns}:${a.startPool}`;
    return { [`data/${ns}/worldgen/structure/${s.id}.json`]: {
      type: 'minecraft:jigsaw', biomes: [...s.biomes], step: s.step, terrain_adaptation: s.terrainAdaptation, spawn_overrides: {},
      start_pool: start, size: a.size, start_height: { absolute: s.y },
      ...(s.vertical === 'absolute' ? {} : { project_start_to_heightmap: s.vertical === 'surface' ? 'WORLD_SURFACE_WG' : 'OCEAN_FLOOR_WG' }),
      max_distance_from_center: a.maxDistance, use_expansion_hack: false,
      ...(a.startJigsawName ? { start_jigsaw_name: a.startJigsawName.includes(':') ? a.startJigsawName : `minecraft:${a.startJigsawName}` } : {}),
    } };
  }
  const pool = {
    fallback: 'minecraft:empty',
    elements: [{ weight: 1, element: { element_type: 'minecraft:single_pool_element', location: s.template, processors: 'minecraft:empty', projection: s.projection } }],
  };
  const structure = {
    type: 'minecraft:jigsaw',
    biomes: [...s.biomes],
    step: s.step,
    terrain_adaptation: s.terrainAdaptation,
    spawn_overrides: {},
    start_pool: `${ns}:${s.id}`,
    size: 1, // size 0 = start inválido no 1.21.1 (JigsawPlacement só registra peças com maxDepth > 0)
    start_height: { absolute: s.y },
    ...(s.vertical === 'absolute' ? {} : { project_start_to_heightmap: s.vertical === 'surface' ? 'WORLD_SURFACE_WG' : 'OCEAN_FLOOR_WG' }),
    max_distance_from_center: 80,
    use_expansion_hack: false,
  };
  return {
    [`data/${ns}/worldgen/template_pool/${s.id}.json`]: pool,
    [`data/${ns}/worldgen/structure/${s.id}.json`]: structure,
  };
}

export function generateStructureSet(ns: string, defs: readonly StructureDef[], t: StructureSetDef): Record<string, unknown> {
  const placement = {
    type: 'minecraft:random_spread',
    spacing: t.spacing,
    separation: t.separation,
    salt: t.salt,
    ...(t.frequency < 1 ? { frequency: t.frequency, frequency_reduction_method: 'default' } : {}),
    spread_type: t.spreadType,
  };
  return { [`data/${ns}/worldgen/structure_set/${t.id}.json`]: { structures: t.structures.map((x) => ({ structure: setEntryRL(ns, defs, x.structure), weight: x.weight })), placement } };
}

// ── Distribuição aproximada: algoritmo real de RandomSpreadStructurePlacement (LegacyRandomSource) ──
const M48 = (1n << 48n) - 1n;
class LegacyRandom {
  private s = 0n;
  setSeed(seed: bigint) { this.s = (BigInt.asIntN(64, seed) ^ 0x5deece66dn) & M48; }
  private next(bits: number): number { this.s = (this.s * 0x5deece66dn + 0xbn) & M48; return Number(BigInt.asIntN(32, this.s >> BigInt(48 - bits))); }
  nextInt(bound: number): number {
    if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    let bits: number, val: number;
    do { bits = this.next(31); val = bits % bound; } while (bits - val + (bound - 1) > 0x7fffffff);
    return val;
  }
  nextFloat(): number { return this.next(24) / (1 << 24); }
  setLargeFeatureWithSalt(seed: bigint, x: number, z: number, salt: number) { this.setSeed(BigInt.asIntN(64, BigInt(x) * 341873128712n + BigInt(z) * 132897987541n + seed + BigInt(salt))); }
}

/** Chunk candidato da região (regionX, regionZ) e se passa no filtro de frequência. Biomas/terreno não são avaliados. */
export function spreadCandidate(seed: bigint, t: Pick<StructureSetDef, 'spacing' | 'separation' | 'salt' | 'frequency' | 'spreadType'>, regionX: number, regionZ: number): { x: number; z: number; kept: boolean } {
  const r = new LegacyRandom();
  r.setLargeFeatureWithSalt(seed, regionX, regionZ, t.salt);
  const k = t.spacing - t.separation;
  const ev = () => (t.spreadType === 'linear' ? r.nextInt(k) : (r.nextInt(k) + r.nextInt(k)) >> 1);
  const x = regionX * t.spacing + ev(), z = regionZ * t.spacing + ev();
  let kept = true;
  if (t.frequency < 1) { const f = new LegacyRandom(); f.setLargeFeatureWithSalt(seed, t.salt, x, z); kept = f.nextFloat() < t.frequency; } // ordem de argumentos idêntica ao vanilla
  return { x, z, kept };
}

/** Tentativas esperadas por 1000×1000 blocos (antes de biomas/terreno). */
export const spreadDensity = (t: Pick<StructureSetDef, 'spacing' | 'frequency'>) => (1e6 / (t.spacing * 16) ** 2) * Math.min(1, t.frequency);

// ── NBT (Structure NBT do Minecraft): leitura para resumo e escrita mínima para fixtures ──
export interface StructureNbtSummary { size: [number, number, number]; dataVersion?: number; blocks: Record<string, number>; palette: number; entities: number; /** 0.8.1: conectores jigsaw do NBT original. */ jigsaws?: JigsawConnector[] }

const MAX_NBT_DEPTH = 512;
/** Lê NBT NÃO comprimido (o chamador descomprime o gzip). Longs viram bigint. Lança erro em dados malformados. */
export function readNbt(bytes: Uint8Array): { name: string; value: unknown } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  let o = 0;
  const need = (n: number) => { if (o + n > bytes.length) throw new Error('NBT truncado'); };
  const u8 = () => { need(1); return dv.getInt8(o++); };
  const i16 = () => { need(2); const v = dv.getInt16(o); o += 2; return v; };
  const i32 = () => { need(4); const v = dv.getInt32(o); o += 4; return v; };
  const str = () => { need(2); const n = dv.getUint16(o); o += 2; need(n); const s = dec.decode(bytes.subarray(o, o + n)); o += n; return s; };
  const count = () => { const n = i32(); if (n < 0 || n > bytes.length) throw new Error('NBT: tamanho inválido'); return n; };
  const payload = (t: number, depth: number): unknown => {
    if (depth > MAX_NBT_DEPTH) throw new Error('NBT profundo demais');
    switch (t) {
      case 1: return u8();
      case 2: return i16();
      case 3: return i32();
      case 4: { need(8); const v = dv.getBigInt64(o); o += 8; return v; }
      case 5: { need(4); const v = dv.getFloat32(o); o += 4; return v; }
      case 6: { need(8); const v = dv.getFloat64(o); o += 8; return v; }
      case 7: { const n = count(); need(n); const v = bytes.slice(o, o + n); o += n; return v; }
      case 8: return str();
      case 9: { const et = u8(); const n = count(); const a: unknown[] = []; for (let i = 0; i < n; i++) a.push(payload(et, depth + 1)); return a; }
      case 10: { const m: Record<string, unknown> = Object.create(null); for (;;) { const ct = u8(); if (ct === 0) return m; const k = str(); if (['__proto__', 'constructor', 'prototype'].includes(k)) throw new Error('NBT: chave inválida'); m[k] = payload(ct, depth + 1); } }
      case 11: { const n = count(); const a: number[] = []; for (let i = 0; i < n; i++) a.push(i32()); return a; }
      case 12: { const n = count(); need(n * 8); const a: bigint[] = []; for (let i = 0; i < n; i++) { a.push(dv.getBigInt64(o)); o += 8; } return a; }
      default: throw new Error(`NBT: tag desconhecida ${t}`);
    }
  };
  const t = u8();
  if (t !== 10) throw new Error('NBT: raiz não é compound');
  const name = str();
  return { name, value: payload(10, 0) };
}

export const isGzip = (b: Uint8Array) => b.length > 18 && b[0] === 0x1f && b[1] === 0x8b;

/** Resumo leve de um Structure NBT (já descomprimido): dimensões, materiais por contagem, entidades. */
export function summarizeStructureNbt(raw: Uint8Array): StructureNbtSummary {
  const root = readNbt(raw).value as Record<string, unknown>;
  const size = root.size as number[] | undefined;
  if (!Array.isArray(size) || size.length !== 3 || !size.every((n) => Number.isInteger(n) && n >= 0)) throw new Error('Structure NBT sem "size" válido.');
  const palette = (Array.isArray(root.palette) ? root.palette : Array.isArray(root.palettes) ? (root.palettes as unknown[])[0] : []) as { Name?: string }[];
  const blocks: Record<string, number> = {};
  for (const b of (Array.isArray(root.blocks) ? root.blocks : []) as { state?: number }[]) {
    const n = palette[b.state ?? -1]?.Name ?? '?';
    blocks[n] = (blocks[n] ?? 0) + 1;
  }
  return { size: [size[0], size[1], size[2]], ...(typeof root.DataVersion === 'number' ? { dataVersion: root.DataVersion } : {}), blocks: Object.fromEntries(Object.entries(blocks).sort(([, a], [, b]) => b - a)), palette: palette.length, entities: Array.isArray(root.entities) ? root.entities.length : 0, jigsaws: readJigsaws(raw) };
}

/** Escreve um Structure NBT mínimo NÃO comprimido (fixtures/testes). Data version 1.21.1 = 3955. */
export function encodeStructureNbt(o: { size: [number, number, number]; palette: { Name: string; Properties?: Record<string, string> }[]; blocks: { pos: [number, number, number]; state: number }[]; dataVersion?: number }): Uint8Array {
  const out: number[] = [];
  const enc = new TextEncoder();
  const i16 = (v: number) => out.push((v >> 8) & 255, v & 255);
  const i32 = (v: number) => out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const str = (s: string) => { const b = enc.encode(s); i16(b.length); out.push(...b); };
  const tag = (t: number, name: string) => { out.push(t); str(name); };
  const intList = (name: string, a: number[]) => { tag(9, name); out.push(3); i32(a.length); a.forEach(i32); };
  tag(10, '');
  tag(3, 'DataVersion'); i32(o.dataVersion ?? 3955);
  intList('size', o.size);
  tag(9, 'palette'); out.push(10); i32(o.palette.length);
  for (const p of o.palette) {
    tag(8, 'Name'); str(p.Name);
    if (p.Properties) { tag(10, 'Properties'); for (const [k, v] of Object.entries(p.Properties)) { tag(8, k); str(v); } out.push(0); }
    out.push(0);
  }
  tag(9, 'blocks'); out.push(10); i32(o.blocks.length);
  for (const b of o.blocks) { intList('pos', b.pos); tag(3, 'state'); i32(b.state); out.push(0); }
  tag(9, 'entities'); out.push(10); i32(0);
  out.push(0);
  return new Uint8Array(out);
}

export function structureReferencedIds(s: StructureDef): { biomes: string[]; templates: string[]; structures: string[] } {
  if (s.assembly) return { biomes: [...new Set(s.biomes)], templates: [], structures: [] };
  return s.reuse ? { biomes: [], templates: [], structures: [s.reuse] } : { biomes: [...new Set(s.biomes)], templates: isValidRL(s.template) ? [s.template] : [], structures: [] };
}
