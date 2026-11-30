import { isValidRL } from './resourceLocation';
import { gzipStored, nbtGet, nbtInt, nbtSet, nbtStr, readNbtTyped, writeNbtTyped, type NbtCompound, type NbtTag } from './nbt';

/**
 * Structure Assembly (0.8.1): composição modular pelo Jigsaw NATIVO do 1.21.1. Peças (templates NBT + conectores),
 * template_pools com pesos e fallback, structure `minecraft:jigsaw` com size (profundidade) e max_distance_from_center.
 * Quem monta é o Minecraft (JigsawPlacement); o preview daqui é uma aproximação por caixas delimitadoras.
 */
export const JIGSAW_ORIENTATIONS = ['north_up', 'east_up', 'south_up', 'west_up', 'up_north', 'up_east', 'up_south', 'up_west', 'down_north', 'down_east', 'down_south', 'down_west'] as const;
export type JigsawOrientation = (typeof JIGSAW_ORIENTATIONS)[number];
export const PIECE_ROLES = ['start', 'building', 'room', 'corridor', 'path', 'crossing', 'end', 'decor'] as const;
export type PieceRole = (typeof PIECE_ROLES)[number];
/** Limites do codec de JigsawStructure 1.21.1. */
export const JIGSAW_MAX_DEPTH = 20;
export const JIGSAW_MAX_DISTANCE = 128;
/** Margem somada por terrain_adaptation ≠ none (JigsawStructure.verifyRange). */
export const TERRAIN_ADAPTATION_PADDING = 12;

/** Bloco jigsaw: só campos que o JigsawBlockEntity 1.21.1 realmente lê. */
export interface JigsawConnector {
  pos: [number, number, number];
  orientation: JigsawOrientation;
  /** Nome deste conector (o pai procura `target` == `name`). */
  name: string;
  /** Nome do conector procurado na peça filha. */
  target: string;
  /** Pool de onde sai a filha (id local do projeto ou ResourceLocation; minecraft:empty = só recebe). */
  pool: string;
  /** Bloco que substitui o jigsaw depois da montagem. */
  finalState: string;
  /** Só importa em conectores verticais: rollable gira livre, aligned exige mesmo topo. */
  joint: 'rollable' | 'aligned';
  placementPriority: number;
  selectionPriority: number;
}
export interface PieceDef {
  /** ID estável (a-z 0-9 _). */
  id: string;
  name: string;
  role: PieceRole;
  /** Template original: data/<ns>/structure/<path>.nbt (nunca alterado). */
  template: string;
  /** undefined = conectores do NBT intactos; definido = conjunto editado → variante gerada em data/<ns>/structure/wf_variant/<id>.nbt. */
  connectors?: JigsawConnector[];
  /** Tamanho para o preview quando o NBT não é do projeto (template de mod/vanilla). */
  size?: [number, number, number];
}
export interface PoolElementDef { /** id de peça do projeto ou "minecraft:empty" (empty_pool_element). */ piece: string; weight: number; projection: 'rigid' | 'terrain_matching' }
export interface PoolDef {
  /** Caminho do pool (a-z 0-9 _ /) no namespace do projeto, ou ResourceLocation completa. */
  id: string;
  name: string;
  elements: PoolElementDef[];
  /** Pool usado ao atingir a profundidade máxima ou quando nenhuma peça cabe (local, RL ou minecraft:empty). */
  fallback: string;
}
/** Composição: StructureDef com `assembly` → start_pool/size/max_distance_from_center em vez do pool de peça única. */
export interface AssemblyDef { startPool: string; size: number; maxDistance: number; startJigsawName?: string }
export const ASSEMBLY_DEFAULTS: AssemblyDef = { startPool: '', size: 6, maxDistance: 80 };
export const POOL_WEIGHT_MAX = 150;

export const EMPTY = 'minecraft:empty';
export const normRL = (s: string) => (s.includes(':') ? s : `minecraft:${s}`);
export const poolRL = (ns: string, id: string) => (id.includes(':') ? id : `${ns}:${id}`);
export const variantTemplate = (ns: string, pieceId: string) => `${ns}:wf_variant/${pieceId}`;
export const pieceLocation = (ns: string, piece: PieceDef) => (piece.connectors ? variantTemplate(ns, piece.id) : piece.template);
export function findPool(ns: string, pools: readonly PoolDef[], ref: string): PoolDef | undefined {
  if (!ref || ref === EMPTY) return undefined;
  return pools.find((x) => x.id === ref || poolRL(ns, x.id) === (ref.includes(':') ? ref : `${ns}:${ref}`));
}
/** Pool referenciado por conector/fallback → RL gravada no NBT/JSON (id local sem ':' vira <ns>:<id>). */
export const poolRefRL = (ns: string, ref: string) => (!ref || ref === EMPTY ? EMPTY : poolRL(ns, ref));

export const frontOf = (o: JigsawOrientation) => o.split('_')[0] as Dir;
export const topOf = (o: JigsawOrientation) => o.split('_')[1] as Dir;
type Dir = 'north' | 'east' | 'south' | 'west' | 'up' | 'down';
const HOR: Dir[] = ['north', 'east', 'south', 'west'];
const isHor = (d: Dir) => HOR.includes(d);
const OPP: Record<Dir, Dir> = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const VEC: Record<Dir, [number, number, number]> = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };

export function newConnector(pos: [number, number, number] = [0, 0, 0], orientation: JigsawOrientation = 'north_up', o: Partial<JigsawConnector> = {}): JigsawConnector {
  return { pos, orientation, name: EMPTY, target: EMPTY, pool: EMPTY, finalState: 'minecraft:air', joint: isHor(frontOf(orientation)) ? 'aligned' : 'rollable', placementPriority: 0, selectionPriority: 0, ...o };
}

/** Pode `child` ser filho de `parent` (independe de rotação)? Igual a JigsawBlock.canAttach após girar a peça filha. */
export function canAttachStatic(parent: JigsawConnector, child: JigsawConnector): boolean {
  if (normRL(parent.target) !== normRL(child.name)) return false;
  const a = frontOf(parent.orientation), b = frontOf(child.orientation);
  return isHor(a) ? isHor(b) : b === OPP[a];
}

export function validateConnector(c: JigsawConnector, size?: readonly number[]): string[] {
  const out: string[] = [];
  if (!c.pos.every(Number.isInteger) || (size && c.pos.some((v, i) => v < 0 || v >= size[i]))) out.push(`posição ${c.pos.join(',')} fora do template${size ? ` ${size.join('×')}` : ''}`);
  if (!(JIGSAW_ORIENTATIONS as readonly string[]).includes(c.orientation)) out.push(`orientação inválida ${c.orientation}`);
  for (const [k, v] of [['name', c.name], ['target', c.target]] as const) if (!isValidRL(normRL(v))) out.push(`${k} inválido "${v}"`);
  if (c.pool !== EMPTY && !(c.pool.includes(':') ? isValidRL(c.pool) : /^[a-z0-9_./-]+$/.test(c.pool))) out.push(`pool inválido "${c.pool}"`);
  if (!parseBlockStateString(c.finalState)) out.push(`final_state inválido "${c.finalState}"`);
  if (c.joint !== 'rollable' && c.joint !== 'aligned') out.push('joint: rollable|aligned');
  if (!Number.isInteger(c.placementPriority) || !Number.isInteger(c.selectionPriority)) out.push('prioridades inteiras');
  return out;
}

export function parseBlockStateString(s: string): { Name: string; Properties?: Record<string, string> } | null {
  const m = /^([a-z0-9_.-]+:[a-z0-9_./-]+|[a-z0-9_./-]+)(?:\[([^\]]*)\])?$/.exec(s.trim());
  if (!m) return null;
  const props: Record<string, string> = {};
  for (const kv of (m[2] ?? '').split(',').map((x) => x.trim()).filter(Boolean)) { const [k, v] = kv.split('='); if (!k || v === undefined) return null; props[k.trim()] = v.trim(); }
  return { Name: normRL(m[1]), ...(Object.keys(props).length ? { Properties: props } : {}) };
}

// ── Conectores no NBT ──
const listOf = (c: NbtCompound, k: string) => { const x = nbtGet(c, k); return x?.t === 9 ? x.v : undefined; };
function palettesOf(root: NbtCompound): NbtTag[][] {
  const single = listOf(root, 'palette');
  if (single) return [single.items];
  return (listOf(root, 'palettes')?.items ?? []).flatMap((p) => (p.t === 9 ? [p.v.items] : []));
}
const stateString = (e: NbtCompound) => {
  const props = nbtGet(e, 'Properties');
  const kv = props?.t === 10 ? props.v.filter(([, v]) => v.t === 8).map(([k, v]) => `${k}=${(v as { v: string }).v}`) : [];
  return `${nbtStr(e, 'Name') ?? 'minecraft:air'}${kv.length ? `[${kv.join(',')}]` : ''}`;
};

/** Conectores jigsaw de um Structure NBT (descomprimido), na ordem dos blocos. */
export function readJigsaws(raw: Uint8Array): JigsawConnector[] {
  const root = readNbtTyped(raw).root;
  const pal = palettesOf(root)[0] ?? [];
  const out: JigsawConnector[] = [];
  for (const b of listOf(root, 'blocks')?.items ?? []) {
    if (b.t !== 10) continue;
    const st = pal[nbtInt(b, 'state') ?? -1];
    if (st?.t !== 10 || nbtStr(st, 'Name') !== 'minecraft:jigsaw') continue;
    const props = nbtGet(st, 'Properties'), pos = nbtGet(b, 'pos'), nbt = nbtGet(b, 'nbt');
    const orientation = (props?.t === 10 ? nbtStr(props, 'orientation') : undefined) ?? 'north_up';
    const be = nbt?.t === 10 ? nbt : undefined;
    const p = pos?.t === 9 ? pos.v.items.map((x) => (x.t === 3 ? x.v : 0)) : [0, 0, 0];
    const jointRaw = nbtStr(be, 'joint');
    out.push({
      pos: [p[0], p[1], p[2]], orientation: (JIGSAW_ORIENTATIONS as readonly string[]).includes(orientation) ? orientation as JigsawOrientation : 'north_up',
      name: nbtStr(be, 'name') ?? EMPTY, target: nbtStr(be, 'target') ?? EMPTY, pool: nbtStr(be, 'pool') ?? EMPTY, finalState: nbtStr(be, 'final_state') ?? 'minecraft:air',
      joint: jointRaw === 'rollable' || jointRaw === 'aligned' ? jointRaw : isHor(frontOf(orientation as JigsawOrientation)) ? 'aligned' : 'rollable',
      placementPriority: nbtInt(be, 'placement_priority') ?? 0, selectionPriority: nbtInt(be, 'selection_priority') ?? 0,
    });
  }
  return out;
}

const str = (v: string): NbtTag => ({ t: 8, v });
const int = (v: number): NbtTag => ({ t: 3, v });
const intList = (a: number[]): NbtTag => ({ t: 9, v: { et: 3, items: a.map(int) } });
const stateTag = (s: { Name: string; Properties?: Record<string, string> }): NbtCompound => ({ t: 10, v: [...(s.Properties ? [['Properties', { t: 10, v: Object.entries(s.Properties).map(([k, v]) => [k, str(v)] as [string, NbtTag]) }] as [string, NbtTag]] : []), ['Name', str(s.Name)]] });
export const jigsawNbt = (ns: string, c: JigsawConnector): NbtCompound => ({ t: 10, v: [
  ['final_state', str(c.finalState)], ['joint', str(c.joint)], ['name', str(normRL(c.name))], ['pool', str(poolRefRL(ns, c.pool))],
  ['id', str('minecraft:jigsaw')], ['placement_priority', int(c.placementPriority)], ['selection_priority', int(c.selectionPriority)], ['target', str(normRL(c.target))],
] });

/**
 * Variante editada: substitui TODOS os jigsaws do NBT pelo conjunto `connectors` (os removidos viram o próprio final_state).
 * Resto do NBT (blocos, entidades, DataVersion, chaves desconhecidas) preservado na ordem original. Entrada/saída descomprimidas.
 */
export function applyConnectors(raw: Uint8Array, connectors: readonly JigsawConnector[], ns: string): Uint8Array {
  const { name, root } = readNbtTyped(raw);
  const pals = palettesOf(root), blocks = listOf(root, 'blocks');
  if (!pals.length || !blocks) throw new Error('Structure NBT sem palette/blocks');
  const sz = nbtGet(root, 'size'), size = sz?.t === 9 ? sz.v.items.map((x) => (x.t === 3 ? x.v : 0)) : [];
  for (const c of connectors) { const e = validateConnector(c, size.length === 3 ? size : undefined); if (e.length) throw new Error(`conector inválido: ${e.join('; ')}`); }
  const stateIdx = (s: { Name: string; Properties?: Record<string, string> }) => {
    const want = stateString(stateTag(s)).replace(/\[(.*)\]/, (_, kv: string) => `[${kv.split(',').sort().join(',')}]`);
    const norm = (e: NbtTag) => (e.t === 10 ? stateString(e).replace(/\[(.*)\]/, (_, kv: string) => `[${kv.split(',').sort().join(',')}]`) : '');
    const i = pals[0].findIndex((e) => norm(e) === want);
    if (i >= 0) return i;
    for (const p of pals) p.push(stateTag(s));
    return pals[0].length - 1;
  };
  const posKey = (b: NbtTag) => { const p = b.t === 10 ? nbtGet(b, 'pos') : undefined; return p?.t === 9 ? p.v.items.map((x) => (x.t === 3 ? x.v : 0)).join(',') : ''; };
  // 1) jigsaws existentes → final_state
  for (const b of blocks.items) {
    if (b.t !== 10) continue;
    const st = pals[0][nbtInt(b, 'state') ?? -1];
    if (st?.t !== 10 || nbtStr(st, 'Name') !== 'minecraft:jigsaw') continue;
    const be = nbtGet(b, 'nbt');
    const fin = parseBlockStateString((be?.t === 10 ? nbtStr(be, 'final_state') : undefined) ?? 'minecraft:air') ?? { Name: 'minecraft:air' };
    nbtSet(b, 'state', int(stateIdx(fin)));
    b.v = b.v.filter(([k]) => k !== 'nbt');
  }
  // 2) conectores pedidos
  for (const c of connectors) {
    const st = stateIdx({ Name: 'minecraft:jigsaw', Properties: { orientation: c.orientation } });
    const k = c.pos.join(',');
    let b = blocks.items.find((x) => posKey(x) === k) as NbtCompound | undefined;
    if (!b) { b = { t: 10, v: [['pos', intList([...c.pos])], ['state', int(st)]] }; blocks.items.push(b); }
    nbtSet(b, 'state', int(st));
    nbtSet(b, 'nbt', jigsawNbt(ns, c));
  }
  if (blocks.items.length && blocks.et !== 10) blocks.et = 10;
  return writeNbtTyped(root, name);
}

// ── JSON nativo ──
export function generatePools(ns: string, pieces: readonly PieceDef[], pools: readonly PoolDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pl of pools) {
    const rl = poolRL(ns, pl.id), [pns, path] = rl.split(':');
    out[`data/${pns}/worldgen/template_pool/${path}.json`] = {
      fallback: poolRefRL(ns, pl.fallback),
      elements: pl.elements.flatMap((e) => {
        if (e.piece === EMPTY) return [{ weight: e.weight, element: { element_type: 'minecraft:empty_pool_element' } }];
        const pc = pieces.find((x) => x.id === e.piece);
        return pc ? [{ weight: e.weight, element: { element_type: 'minecraft:single_pool_element', location: pieceLocation(ns, pc), processors: 'minecraft:empty', projection: e.projection } }] : [];
      }),
    };
  }
  return out;
}

// ── Análise de conexões (estática) ──
export interface ResolvedPiece { id: string; name: string; role: PieceRole; size?: [number, number, number]; connectors: JigsawConnector[] }
export type EdgeStatus = 'ok' | 'incompatible' | 'missing_pool' | 'external' | 'receive_only' | 'empty_pool';
export interface ConnectorEdge { piece: string; index: number; pool: string; status: EdgeStatus; matches: string[] }

/** Peças candidatas de um pool local (elementos + fallback local, um nível como no JigsawPlacement). */
export function poolCandidates(ns: string, pools: readonly PoolDef[], ref: string): { pieces: string[]; local: boolean; empty: boolean } {
  const pl = findPool(ns, pools, ref);
  if (!pl) return { pieces: [], local: false, empty: ref === EMPTY || !ref };
  const fb = findPool(ns, pools, pl.fallback);
  const ids = [...pl.elements, ...(fb?.elements ?? [])].map((e) => e.piece).filter((x) => x !== EMPTY);
  return { pieces: [...new Set(ids)], local: true, empty: !ids.length };
}

export function analyzeConnections(ns: string, pieces: readonly ResolvedPiece[], pools: readonly PoolDef[]): ConnectorEdge[] {
  const out: ConnectorEdge[] = [];
  for (const pc of pieces) pc.connectors.forEach((c, index) => {
    const pool = c.pool;
    if (!pool || pool === EMPTY) return out.push({ piece: pc.id, index, pool, status: 'receive_only', matches: [] });
    const cand = poolCandidates(ns, pools, pool);
    if (!cand.local) return out.push({ piece: pc.id, index, pool, status: pool.includes(':') && pool.split(':')[0] !== ns ? 'external' : 'missing_pool', matches: [] });
    if (cand.empty) return out.push({ piece: pc.id, index, pool, status: 'empty_pool', matches: [] });
    const matches = cand.pieces.filter((id) => pieces.find((x) => x.id === id)?.connectors.some((cc) => canAttachStatic(c, cc)));
    out.push({ piece: pc.id, index, pool, status: matches.length ? 'ok' : 'incompatible', matches });
  });
  return out;
}

// ── Preview aproximado (caixas) ──
export interface PlacedPiece { piece: string; role: PieceRole; rot: number; depth: number; min: [number, number, number]; max: [number, number, number]; via?: number }
export interface AssemblyPreview { placed: PlacedPiece[]; open: { pos: [number, number, number]; dir: string; piece: number }[]; depthReached: number; capped: boolean }
type V3 = [number, number, number];
const rotV = (p: readonly number[], r: number): V3 => { const [x, y, z] = p; return r === 0 ? [x, y, z] : r === 1 ? [-z, y, x] : r === 2 ? [-x, y, -z] : [z, y, -x]; };
const rotD = (d: Dir, r: number): Dir => (isHor(d) ? HOR[(HOR.indexOf(d) + r) % 4] : d);
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle<T>(a: T[], r: () => number): T[] { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/**
 * Aproximação do JigsawPlacement (BFS, pools embaralhados por peso, fallback na profundidade máxima, 4 rotações,
 * conector filho com name == target, colisão por caixa, raio max_distance). RNG próprio: NÃO reproduz a seed do Minecraft.
 */
export function previewAssembly(ns: string, pieces: readonly ResolvedPiece[], pools: readonly PoolDef[], a: AssemblyDef, seed: number, maxPieces = 400): AssemblyPreview {
  const r = rng(seed);
  const byId = new Map(pieces.map((x) => [x.id, x]));
  const sizeOf = (pc: ResolvedPiece): V3 => pc.size ?? [1, 1, 1];
  const shuffled = (ref: string) => {
    const pl = findPool(ns, pools, ref);
    if (!pl) return [] as string[];
    const list = shuffle(pl.elements.flatMap((e) => Array<string>(Math.max(1, Math.min(POOL_WEIGHT_MAX, e.weight))).fill(e.piece)), r);
    return list.filter((x, i) => list.indexOf(x) === i);
  };
  const box = (pc: ResolvedPiece, rot: number, off: V3): { min: V3; max: V3 } => {
    const s = sizeOf(pc), c1 = rotV([0, 0, 0], rot), c2 = rotV([s[0] - 1, s[1] - 1, s[2] - 1], rot);
    return { min: [0, 1, 2].map((i) => Math.min(c1[i], c2[i]) + off[i]) as V3, max: [0, 1, 2].map((i) => Math.max(c1[i], c2[i]) + off[i]) as V3 };
  };
  const hit = (b: { min: V3; max: V3 }, o: PlacedPiece) => [0, 1, 2].every((i) => b.min[i] <= o.max[i] && b.max[i] >= o.min[i]);
  const out: AssemblyPreview = { placed: [], open: [], depthReached: 0, capped: false };
  const startIds = shuffled(a.startPool).filter((x) => x !== EMPTY);
  const start = startIds.map((id) => byId.get(id)).find(Boolean);
  if (!start) return out;
  const rot0 = Math.floor(r() * 4);
  const sj = a.startJigsawName ? start.connectors.find((c) => normRL(c.name) === normRL(a.startJigsawName!)) : undefined;
  const off0: V3 = sj ? rotV(sj.pos, rot0).map((v) => -v) as V3 : [0, 0, 0];
  const b0 = box(start, rot0, off0);
  const cx = (b0.min[0] + b0.max[0]) / 2, cz = (b0.min[2] + b0.max[2]) / 2;
  out.placed.push({ piece: start.id, role: start.role, rot: rot0, depth: 0, ...b0 });
  const offs = new Map<number, V3>([[0, off0]]);
  const queue: number[] = a.size > 0 ? [0] : [];
  while (queue.length) {
    const pi = queue.shift()!, P = out.placed[pi], pc = byId.get(P.piece)!, off = offs.get(pi)!;
    out.depthReached = Math.max(out.depthReached, P.depth);
    const conns = shuffle(pc.connectors.map((c, i) => ({ c, i })), r).sort((x, y) => y.c.selectionPriority - x.c.selectionPriority);
    for (const { c, i } of conns) {
      if (i === P.via || !c.pool || c.pool === EMPTY) continue;
      const front = rotD(frontOf(c.orientation), P.rot), top = rotD(topOf(c.orientation), P.rot);
      const wpos = rotV(c.pos, P.rot).map((v, k) => v + off[k]) as V3;
      const tpos = wpos.map((v, k) => v + VEC[front][k]) as V3;
      const pl = findPool(ns, pools, c.pool);
      const list = [...(P.depth !== a.size ? shuffled(c.pool) : []), ...(pl ? shuffled(pl.fallback) : [])];
      let done = false;
      for (const el of list) {
        if (el === EMPTY) { done = true; break; }
        const child = byId.get(el);
        if (!child) continue;
        for (const rot of shuffle([0, 1, 2, 3], r)) {
          for (const { c: cc, i: ci } of shuffle(child.connectors.map((x, k) => ({ c: x, i: k })), r)) {
            const cf = rotD(frontOf(cc.orientation), rot), ct = rotD(topOf(cc.orientation), rot);
            if (cf !== OPP[front] || normRL(c.target) !== normRL(cc.name) || (c.joint === 'aligned' && !isHor(front) && ct !== top)) continue;
            const cp = rotV(cc.pos, rot), coff = tpos.map((v, k) => v - cp[k]) as V3, b = box(child, rot, coff);
            if (Math.max(Math.abs(b.min[0] - cx), Math.abs(b.max[0] - cx), Math.abs(b.min[2] - cz), Math.abs(b.max[2] - cz)) > a.maxDistance) continue;
            if (out.placed.some((o) => hit(b, o))) continue;
            if (out.placed.length >= maxPieces) { out.capped = true; return out; }
            out.placed.push({ piece: child.id, role: child.role, rot, depth: P.depth + 1, ...b, via: ci });
            offs.set(out.placed.length - 1, coff);
            if (P.depth + 1 <= a.size) queue.push(out.placed.length - 1);
            done = true; break;
          }
          if (done) break;
        }
        if (done) break;
      }
      if (!done) out.open.push({ pos: wpos, dir: front, piece: pi });
    }
  }
  return out;
}

// ── Presets (pontos de partida editáveis; geometria placeholder) ──
export type AssemblyPresetKind = 'village' | 'dungeon' | 'ruins';
export interface AssemblyPreset {
  pieces: PieceDef[]; pools: PoolDef[]; startPool: string;
  assembly: AssemblyDef; placement: { step: string; terrainAdaptation: string; vertical: 'surface' | 'absolute'; y: number };
  /** Structure NBTs gzip (caminho data/<ns>/structure/...nbt → bytes) a importar como do usuário. */
  templates: Record<string, Uint8Array>;
}

type Fill = (x: number, y: number, z: number) => string | null;
export function buildTemplateNbt(size: V3, fill: Fill, conns: readonly JigsawConnector[], ns: string): Uint8Array {
  const palette: string[] = [];
  const idx = (s: string) => { let i = palette.indexOf(s); if (i < 0) { palette.push(s); i = palette.length - 1; } return i; };
  const blocks: NbtCompound[] = [];
  for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) for (let x = 0; x < size[0]; x++) {
    const c = conns.find((k) => k.pos[0] === x && k.pos[1] === y && k.pos[2] === z);
    const s = c ? `minecraft:jigsaw[orientation=${c.orientation}]` : fill(x, y, z);
    if (s === null) continue;
    blocks.push({ t: 10, v: [['pos', intList([x, y, z])], ['state', int(idx(s))], ...(c ? [['nbt', jigsawNbt(ns, c)] as [string, NbtTag]] : [])] });
  }
  const root: NbtCompound = { t: 10, v: [
    ['DataVersion', int(3955)], ['size', intList([...size])],
    ['palette', { t: 9, v: { et: 10, items: palette.map((s) => stateTag(parseBlockStateString(s)!)) } }],
    ['blocks', { t: 9, v: { et: 10, items: blocks } }], ['entities', { t: 9, v: { et: 10, items: [] } }],
  ] };
  return gzipStored(writeNbtTyped(root));
}

export function assemblyPreset(kind: AssemblyPresetKind, ns: string, prefix: string): AssemblyPreset {
  const P = prefix, n = (s: string) => `${ns}:${P}_${s}`, pool = (s: string) => `${P}/${s}`;
  const templates: Record<string, Uint8Array> = {}, pieces: PieceDef[] = [];
  const C = (pos: V3, o: JigsawOrientation, name: string, target: string, pl: string, fin: string) => newConnector(pos, o, { name, target, pool: pl, finalState: fin });
  const piece = (id: string, role: PieceRole, size: V3, fill: Fill, conns: JigsawConnector[]) => {
    templates[`data/${ns}/structure/${P}/${id}.nbt`] = buildTemplateNbt(size, fill, conns, ns);
    pieces.push({ id: `${P.replace(/\//g, '_')}_${id}`, name: `${P} ${id}`, role, template: `${ns}:${P}/${id}` });
  };
  const pid = (id: string) => `${P.replace(/\//g, '_')}_${id}`;
  const room = (sx: number, sy: number, sz: number, floor: string, wall: string, roof: string | null, doors: V3[]): Fill => (x, y, z) => {
    if (y === 0) return floor;
    if (roof && y === sy - 1) return roof;
    const edge = x === 0 || z === 0 || x === sx - 1 || z === sz - 1;
    if (!edge) return 'minecraft:air';
    return doors.some((d) => d[0] === x && d[2] === z && y <= d[1] + 1 && y >= d[1]) ? 'minecraft:air' : wall;
  };
  const E = (p: PoolElementDef['piece'], weight: number, projection: PoolElementDef['projection'] = 'rigid'): PoolElementDef => ({ piece: p, weight, projection });
  if (kind === 'village') {
    const st = n('street'), sd = n('side'), dr = n('door'), S = pool('streets'), H = pool('houses');
    piece('plaza', 'start', [9, 1, 9], () => 'minecraft:cobblestone', [C([4, 0, 0], 'north_up', st, st, S, 'minecraft:cobblestone'), C([8, 0, 4], 'east_up', st, st, S, 'minecraft:cobblestone'), C([4, 0, 8], 'south_up', st, st, S, 'minecraft:cobblestone'), C([0, 0, 4], 'west_up', st, st, S, 'minecraft:cobblestone')]);
    piece('street', 'path', [3, 1, 9], () => 'minecraft:dirt_path', [C([1, 0, 0], 'north_up', st, st, S, 'minecraft:dirt_path'), C([1, 0, 8], 'south_up', st, st, S, 'minecraft:dirt_path'), C([2, 0, 4], 'east_up', sd, dr, H, 'minecraft:dirt_path'), C([0, 0, 4], 'west_up', sd, dr, H, 'minecraft:dirt_path')]);
    piece('crossing', 'crossing', [5, 1, 5], () => 'minecraft:gravel', [C([2, 0, 0], 'north_up', st, st, S, 'minecraft:gravel'), C([4, 0, 2], 'east_up', st, st, S, 'minecraft:gravel'), C([2, 0, 4], 'south_up', st, st, S, 'minecraft:gravel'), C([0, 0, 2], 'west_up', st, st, S, 'minecraft:gravel')]);
    piece('street_end', 'end', [3, 1, 3], () => 'minecraft:dirt_path', [C([1, 0, 0], 'north_up', st, EMPTY, EMPTY, 'minecraft:dirt_path')]);
    piece('house_small', 'building', [5, 4, 5], room(5, 4, 5, 'minecraft:oak_planks', 'minecraft:oak_planks', 'minecraft:spruce_planks', [[2, 1, 4]]), [C([2, 0, 4], 'south_up', dr, EMPTY, EMPTY, 'minecraft:oak_planks')]);
    piece('house_big', 'building', [7, 5, 7], room(7, 5, 7, 'minecraft:cobblestone', 'minecraft:stripped_oak_log', 'minecraft:dark_oak_planks', [[3, 1, 6]]), [C([3, 0, 6], 'south_up', dr, EMPTY, EMPTY, 'minecraft:cobblestone')]);
    const pools: PoolDef[] = [
      { id: pool('start'), name: `${P}: início`, elements: [E(pid('plaza'), 1, 'terrain_matching')], fallback: EMPTY },
      { id: S, name: `${P}: ruas`, elements: [E(pid('street'), 4, 'terrain_matching'), E(pid('crossing'), 1, 'terrain_matching')], fallback: pool('ends') },
      { id: pool('ends'), name: `${P}: fins de rua`, elements: [E(pid('street_end'), 1, 'terrain_matching')], fallback: EMPTY },
      { id: H, name: `${P}: casas`, elements: [E(pid('house_small'), 3), E(pid('house_big'), 1), E(EMPTY, 2)], fallback: EMPTY },
    ];
    return { pieces, pools, startPool: pool('start'), assembly: { startPool: pool('start'), size: 6, maxDistance: 80 }, placement: { step: 'surface_structures', terrainAdaptation: 'beard_thin', vertical: 'surface', y: 0 }, templates };
  }
  if (kind === 'dungeon') {
    const d = n('door'), Hl = pool('halls'), stone = 'minecraft:stone_bricks';
    piece('room', 'room', [9, 5, 9], room(9, 5, 9, stone, stone, stone, [[4, 1, 0], [8, 1, 4], [4, 1, 8], [0, 1, 4]]), [C([4, 1, 0], 'north_up', d, d, Hl, 'minecraft:air'), C([8, 1, 4], 'east_up', d, d, Hl, 'minecraft:air'), C([4, 1, 8], 'south_up', d, d, Hl, 'minecraft:air'), C([0, 1, 4], 'west_up', d, d, Hl, 'minecraft:air')]);
    const corr: Fill = (x, y) => (y === 0 || y === 3 || x !== 1 ? stone : 'minecraft:air');
    piece('corridor', 'corridor', [3, 4, 7], corr, [C([1, 1, 0], 'north_up', d, d, Hl, 'minecraft:air'), C([1, 1, 6], 'south_up', d, d, Hl, 'minecraft:air')]);
    piece('crossing', 'crossing', [5, 4, 5], room(5, 4, 5, stone, stone, stone, [[2, 1, 0], [4, 1, 2], [2, 1, 4], [0, 1, 2]]), [C([2, 1, 0], 'north_up', d, d, Hl, 'minecraft:air'), C([4, 1, 2], 'east_up', d, d, Hl, 'minecraft:air'), C([2, 1, 4], 'south_up', d, d, Hl, 'minecraft:air'), C([0, 1, 2], 'west_up', d, d, Hl, 'minecraft:air')]);
    piece('cap', 'end', [3, 4, 1], () => 'minecraft:mossy_stone_bricks', [C([1, 1, 0], 'north_up', d, EMPTY, EMPTY, 'minecraft:mossy_stone_bricks')]);
    const pools: PoolDef[] = [
      { id: pool('start'), name: `${P}: início`, elements: [E(pid('room'), 1)], fallback: EMPTY },
      { id: Hl, name: `${P}: salas e corredores`, elements: [E(pid('corridor'), 4), E(pid('room'), 2), E(pid('crossing'), 1)], fallback: pool('caps') },
      { id: pool('caps'), name: `${P}: terminações`, elements: [E(pid('cap'), 1)], fallback: EMPTY },
    ];
    return { pieces, pools, startPool: pool('start'), assembly: { startPool: pool('start'), size: 5, maxDistance: 64 }, placement: { step: 'underground_structures', terrainAdaptation: 'bury', vertical: 'absolute', y: 20 }, templates };
  }
  const ru = n('ruin'), Sc = pool('scatter'), crk = 'minecraft:cracked_stone_bricks', mc = 'minecraft:mossy_cobblestone';
  const broken: Fill = (x, y, z) => (y === 0 ? mc : (x * 7 + z * 3 + y * 5) % 4 === 0 ? crk : null);
  piece('core', 'start', [7, 4, 7], (x, y, z) => (y === 0 ? crk : (x === 0 || z === 0 || x === 6 || z === 6) && (x + z + y) % 3 !== 0 ? crk : null), [C([3, 0, 0], 'north_up', ru, ru, Sc, mc), C([6, 0, 3], 'east_up', ru, ru, Sc, mc), C([3, 0, 6], 'south_up', ru, ru, Sc, mc), C([0, 0, 3], 'west_up', ru, ru, Sc, mc)]);
  piece('wall', 'path', [5, 3, 3], broken, [C([2, 0, 0], 'north_up', ru, ru, Sc, mc), C([2, 0, 2], 'south_up', ru, ru, Sc, mc)]);
  piece('pillar', 'decor', [3, 5, 3], (x, y, z) => (y === 0 ? mc : x === 1 && z === 1 && y < 4 ? crk : null), [C([1, 0, 0], 'north_up', ru, EMPTY, EMPTY, mc)]);
  piece('hall', 'room', [7, 3, 7], broken, [C([3, 0, 0], 'north_up', ru, ru, Sc, mc), C([6, 0, 3], 'east_up', ru, ru, Sc, mc), C([3, 0, 6], 'south_up', ru, ru, Sc, mc)]);
  piece('rubble', 'end', [3, 1, 3], () => 'minecraft:gravel', [C([1, 0, 0], 'north_up', ru, EMPTY, EMPTY, 'minecraft:gravel')]);
  const pools: PoolDef[] = [
    { id: pool('start'), name: `${P}: início`, elements: [E(pid('core'), 1)], fallback: EMPTY },
    { id: Sc, name: `${P}: dispersão`, elements: [E(pid('wall'), 3), E(pid('pillar'), 2), E(pid('hall'), 1)], fallback: pool('rubble') },
    { id: pool('rubble'), name: `${P}: entulho`, elements: [E(pid('rubble'), 1, 'terrain_matching')], fallback: EMPTY },
  ];
  return { pieces, pools, startPool: pool('start'), assembly: { startPool: pool('start'), size: 4, maxDistance: 48 }, placement: { step: 'surface_structures', terrainAdaptation: 'beard_box', vertical: 'surface', y: 0 }, templates };
}
