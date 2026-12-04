/**
 * NBT tipado com round-trip byte a byte (ordem de chaves, tipos de lista, MUTF-8 do Java) + gzip/inflate síncronos,
 * para editar conectores Jigsaw sem depender de zlib (navegador e Node). O gzip gerado usa blocos "stored": determinístico.
 */
export type NbtTag =
  | { t: 1 | 2 | 3 | 5 | 6; v: number } | { t: 4; v: bigint } | { t: 7; v: Uint8Array } | { t: 8; v: string }
  | { t: 9; v: { et: number; items: NbtTag[] } } | { t: 10; v: [string, NbtTag][] } | { t: 11; v: number[] } | { t: 12; v: bigint[] };
export type NbtCompound = Extract<NbtTag, { t: 10 }>;

// ── MUTF-8 (DataInput.readUTF/writeUTF) ──
function mutf8Decode(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length;) {
    const c = b[i++];
    if (c < 0x80) s += String.fromCharCode(c);
    else if ((c & 0xe0) === 0xc0) s += String.fromCharCode(((c & 0x1f) << 6) | (b[i++] & 0x3f));
    else { s += String.fromCharCode(((c & 0x0f) << 12) | ((b[i] & 0x3f) << 6) | (b[i + 1] & 0x3f)); i += 2; }
  }
  return s;
}
function mutf8Encode(s: string): number[] {
  const o: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    if (u >= 1 && u <= 0x7f) o.push(u);
    else if (u <= 0x7ff) o.push(0xc0 | (u >> 6), 0x80 | (u & 0x3f));
    else o.push(0xe0 | (u >> 12), 0x80 | ((u >> 6) & 0x3f), 0x80 | (u & 0x3f));
  }
  return o;
}

export function readNbtTyped(bytes: Uint8Array): { name: string; root: NbtCompound } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const need = (n: number) => { if (o + n > bytes.length) throw new Error('NBT truncado'); };
  const str = () => { need(2); const n = dv.getUint16(o); o += 2; need(n); const s = mutf8Decode(bytes.subarray(o, o + n)); o += n; return s; };
  const count = () => { need(4); const n = dv.getInt32(o); o += 4; if (n < 0 || n > bytes.length) throw new Error('NBT: tamanho inválido'); return n; };
  const tag = (t: number, d: number): NbtTag => {
    if (d > 512) throw new Error('NBT profundo demais');
    switch (t) {
      case 1: need(1); return { t, v: dv.getInt8(o++) };
      case 2: { need(2); const v = dv.getInt16(o); o += 2; return { t, v }; }
      case 3: { need(4); const v = dv.getInt32(o); o += 4; return { t, v }; }
      case 4: { need(8); const v = dv.getBigInt64(o); o += 8; return { t, v }; }
      case 5: { need(4); const v = dv.getFloat32(o); o += 4; return { t, v }; }
      case 6: { need(8); const v = dv.getFloat64(o); o += 8; return { t, v }; }
      case 7: { const n = count(); need(n); const v = bytes.slice(o, o + n); o += n; return { t, v }; }
      case 8: return { t, v: str() };
      case 9: { need(1); const et = dv.getInt8(o++); const n = count(); const items: NbtTag[] = []; for (let i = 0; i < n; i++) items.push(tag(et, d + 1)); return { t, v: { et, items } }; }
      case 10: { const v: [string, NbtTag][] = []; for (;;) { need(1); const ct = dv.getInt8(o++); if (ct === 0) return { t, v }; const k = str(); v.push([k, tag(ct, d + 1)]); } }
      case 11: { const n = count(); need(n * 4); const v: number[] = []; for (let i = 0; i < n; i++, o += 4) v.push(dv.getInt32(o)); return { t, v }; }
      case 12: { const n = count(); need(n * 8); const v: bigint[] = []; for (let i = 0; i < n; i++, o += 8) v.push(dv.getBigInt64(o)); return { t, v }; }
      default: throw new Error(`NBT: tag desconhecida ${t}`);
    }
  };
  need(1);
  if (dv.getInt8(o++) !== 10) throw new Error('NBT: raiz não é compound');
  const name = str();
  return { name, root: tag(10, 0) as NbtCompound };
}

export function writeNbtTyped(root: NbtCompound, name = ''): Uint8Array {
  const out: number[] = [];
  const b8 = new DataView(new ArrayBuffer(8));
  const raw = (n: number) => { for (let i = 0; i < n; i++) out.push(b8.getUint8(i)); };
  const i32 = (v: number) => { b8.setInt32(0, v); raw(4); };
  const str = (s: string) => { const e = mutf8Encode(s); if (e.length > 65535) throw new Error('NBT: string longa demais'); out.push(e.length >> 8, e.length & 255, ...e); };
  const w = (x: NbtTag): void => {
    switch (x.t) {
      case 1: out.push(x.v & 255); return;
      case 2: b8.setInt16(0, x.v); raw(2); return;
      case 3: i32(x.v); return;
      case 4: b8.setBigInt64(0, x.v); raw(8); return;
      case 5: b8.setFloat32(0, x.v); raw(4); return;
      case 6: b8.setFloat64(0, x.v); raw(8); return;
      case 7: i32(x.v.length); for (const b of x.v) out.push(b); return;
      case 8: str(x.v); return;
      case 9: out.push(x.v.et & 255); i32(x.v.items.length); x.v.items.forEach(w); return;
      case 10: for (const [k, c] of x.v) { out.push(c.t); str(k); w(c); } out.push(0); return;
      case 11: i32(x.v.length); x.v.forEach(i32); return;
      case 12: i32(x.v.length); for (const v of x.v) { b8.setBigInt64(0, v); raw(8); } return;
    }
  };
  out.push(10); str(name); w(root);
  return new Uint8Array(out);
}

export const nbtGet = (c: NbtCompound, k: string): NbtTag | undefined => c.v.find(([n]) => n === k)?.[1];
export function nbtSet(c: NbtCompound, k: string, tag: NbtTag): void { const e = c.v.find(([n]) => n === k); if (e) e[1] = tag; else c.v.push([k, tag]); }
export const nbtStr = (c: NbtCompound | undefined, k: string): string | undefined => { const x = c && nbtGet(c, k); return x?.t === 8 ? x.v : undefined; };
export const nbtInt = (c: NbtCompound | undefined, k: string): number | undefined => { const x = c && nbtGet(c, k); return x && (x.t === 1 || x.t === 2 || x.t === 3) ? x.v : undefined; };

// ── gzip ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** gzip com blocos deflate "stored" (sem compressão): síncrono e byte-determinístico (mtime 0). */
export function gzipStored(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(10 + data.length + blocks * 5 + 8);
  out.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  let o = 10;
  for (let i = 0; i < blocks; i++) {
    const s = i * 65535, n = Math.min(65535, data.length - s);
    out.set([i === blocks - 1 ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255], o); o += 5;
    out.set(data.subarray(s, s + n), o); o += n;
  }
  const dv = new DataView(out.buffer);
  dv.setUint32(o, crc32(data), true); dv.setUint32(o + 4, data.length >>> 0, true);
  return out;
}

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
type Huff = { count: Uint16Array; sym: Uint16Array };
function huff(lens: ArrayLike<number>, n: number): Huff {
  const count = new Uint16Array(16), sym = new Uint16Array(n), offs = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lens[i]]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let i = 0; i < n; i++) if (lens[i]) sym[offs[lens[i]]++] = i;
  return { count, sym };
}

/** gunzip síncrono (inflate RFC 1951, estilo puff). Limite de saída para evitar bombas. */
export function gunzipBytes(src: Uint8Array, maxOut = 64 * 1024 * 1024): Uint8Array {
  if (src.length < 18 || src[0] !== 0x1f || src[1] !== 0x8b || src[2] !== 8) throw new Error('não é gzip');
  const flg = src[3];
  let p = 10;
  if (flg & 4) p += 2 + (src[p] | (src[p + 1] << 8));
  if (flg & 8) { while (src[p++]); }
  if (flg & 16) { while (src[p++]); }
  if (flg & 2) p += 2;
  let out = new Uint8Array(Math.max(1024, src.length * 4)), n = 0;
  const put = (b: number) => { if (n === out.length) { if (n >= maxOut) throw new Error('gzip: saída grande demais'); const x = new Uint8Array(n * 2); x.set(out); out = x; } out[n++] = b; };
  let bitbuf = 0, bitcnt = 0;
  const bits = (k: number) => { while (bitcnt < k) { if (p >= src.length) throw new Error('gzip truncado'); bitbuf |= src[p++] << bitcnt; bitcnt += 8; } const v = bitbuf & ((1 << k) - 1); bitbuf >>>= k; bitcnt -= k; return v; };
  const decode = (h: Huff) => { let code = 0, first = 0, index = 0; for (let len = 1; len < 16; len++) { code |= bits(1); const c = h.count[len]; if (code - c < first) return h.sym[index + (code - first)]; index += c; first = (first + c) << 1; code <<= 1; } throw new Error('gzip: código inválido'); };
  const fixedL = (() => { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280); return huff(l, 288); })();
  const fixedD = huff(new Uint8Array(30).fill(5), 30);
  let last = 0;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitbuf = 0; bitcnt = 0;
      const len = src[p] | (src[p + 1] << 8); p += 4;
      if (p + len > src.length) throw new Error('gzip truncado');
      for (let i = 0; i < len; i++) put(src[p++]);
      continue;
    }
    let lh = fixedL, dh = fixedD;
    if (type === 2) {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < nc; i++) cl[ORDER[i]] = bits(3);
      const ch = huff(cl, 19), lens = new Uint8Array(nl + nd);
      for (let i = 0; i < nl + nd;) {
        const s = decode(ch);
        if (s < 16) lens[i++] = s;
        else { const [v, r] = s === 16 ? [lens[i - 1], 3 + bits(2)] : s === 17 ? [0, 3 + bits(3)] : [0, 11 + bits(7)]; if (s === 16 && i === 0) throw new Error('gzip inválido'); for (let k = 0; k < r; k++) lens[i++] = v; }
      }
      lh = huff(lens, nl); dh = huff(lens.subarray(nl), nd);
    } else if (type !== 1) throw new Error('gzip: bloco inválido');
    for (;;) {
      const s = decode(lh);
      if (s < 256) put(s);
      else if (s === 256) break;
      else {
        const li = s - 257; if (li >= 29) throw new Error('gzip inválido');
        const len = LBASE[li] + bits(LEXT[li]), ds = decode(dh), dist = DBASE[ds] + bits(DEXT[ds]);
        if (dist > n) throw new Error('gzip: distância inválida');
        for (let k = 0; k < len; k++) put(out[n - dist]);
      }
    }
  } while (!last);
  return out.slice(0, n);
}
