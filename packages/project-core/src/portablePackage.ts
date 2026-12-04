import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js';
import { crc32, readNbt, isValidRL } from '@worldforge/worldgen';
import { limits, keys, isRecord, readData, type ExchangeInput } from './blueprint';
import { sha256 } from './sha256';

const decoder = new TextDecoder('utf-8', { fatal: true });
const assetPath =
  /^(?:data\/[a-z0-9_-]+\/structure\/[a-z0-9_./-]+\.nbt|assets\/[a-z0-9_-]+\/(?:textures\/[a-z0-9_./-]+\.png|(?:models|blockstates|geo)\/[a-z0-9_./-]+\.json))$/;
const safePath = (s: string) =>
  s.length <= 240 && s.split('/').every((p) => p && p !== '.' && p !== '..' && /^[a-z0-9_.-]+$/.test(p));
async function boundedStream(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Expanded data exceeds limit');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}
async function validateAsset(path: string, bytes: Uint8Array) {
  if (path.endsWith('.json')) {
    if (!isRecord(readData(decoder.decode(bytes)))) throw new Error('Expected JSON object');
  } else if (path.endsWith('.png')) {
    if (bytes.length > 256 * 1024) throw new Error('Texture exceeds editor storage limit (256 KiB)');
    if (bytes.length < 45 || ![137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => bytes[i] === x))
      throw new Error('Invalid PNG signature');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let data = false;
    for (let i = 8; i + 12 <= bytes.length;) {
      const n = view.getUint32(i),
        end = i + 12 + n;
      if (end > bytes.length || crc32(bytes.subarray(i + 4, end - 4)) !== view.getUint32(end - 4))
        throw new Error('Invalid PNG chunk');
      const tag = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
      if (
        i === 8 &&
        (tag !== 'IHDR' || n !== 13 || [view.getUint32(16), view.getUint32(20)].some((d) => d < 1 || d > 4096))
      )
        throw new Error('Invalid PNG header/size');
      if (tag === 'IDAT') data = true;
      if (tag === 'IEND' && end === bytes.length && n === 0 && data) return;
      i = end;
    }
    throw new Error('Incomplete PNG');
  } else {
    const raw = await boundedStream(
      new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')),
      4 * 1024 * 1024,
    );
    const nbt = readNbt(raw).value;
    if (
      !isRecord(nbt) ||
      !Array.isArray(nbt.size) ||
      nbt.size.length !== 3 ||
      nbt.size.some((n) => !Number.isInteger(n) || n < 1 || n > 512)
    )
      throw new Error('Invalid structure dimensions');
    const palettes = nbt.palettes ?? [nbt.palette];
    if (
      !Array.isArray(palettes) ||
      !palettes.length ||
      !palettes.every(
        (p) =>
          Array.isArray(p) &&
          p.length &&
          p.every((v) => isRecord(v) && typeof v.Name === 'string' && isValidRL(v.Name)),
      )
    )
      throw new Error('Invalid structure palette');
    function passive(value: unknown, depth: number) {
      if (depth > 64) throw new Error('Structure metadata too deep');
      if (
        typeof value === 'string' &&
        (/^(?:minecraft:)?(?:(?:repeating_|chain_)?command_block(?:_minecart)?|structure_block)$/.test(value) ||
          /"(?:action|type)"\s*:\s*"(?:minecraft:)?run_command"/.test(value))
      )
        throw new Error('Executable structure content');
      if (Array.isArray(value)) {
        for (const item of value) passive(item, depth + 1);
      } else if (isRecord(value) && !ArrayBuffer.isView(value))
        for (const [k, v] of Object.entries(value)) {
          if (k.toLowerCase() === 'command') throw new Error('Executable structure metadata');
          passive(v, depth + 1);
        }
    }
    passive(nbt, 0);
    const size = nbt.size;
    if (
      !Array.isArray(nbt.blocks) ||
      !nbt.blocks.every(
        (b) =>
          isRecord(b) &&
          Number.isInteger(b.state) &&
          Number(b.state) >= 0 &&
          palettes.every((p) => Number(b.state) < p.length) &&
          Array.isArray(b.pos) &&
          b.pos.length === 3 &&
          b.pos.every((x, i) => Number.isInteger(x) && x >= 0 && x < size[i]),
      )
    )
      throw new Error('Invalid structure block');
  }
}
/** Reads only bounded data entries. No extraction to a filesystem and no ZIP filename normalization. */
export async function readExchange(bytes: Uint8Array, zip: boolean): Promise<ExchangeInput> {
  if (bytes.length > (zip ? limits.archive : limits.json)) throw new Error('Input exceeds size limit');
  if (!zip) return { text: decoder.decode(bytes), assets: [] };
  const reader = new ZipReader(new Uint8ArrayReader(bytes), {
    useWebWorkers: false,
    checkSignature: true,
    checkOverlappingEntry: true,
  });
  const files = new Map<string, Uint8Array>(),
    names = new Set<string>();
  let total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const path = entry.filename;
      if (
        names.size >= limits.files ||
        names.has(path) ||
        !safePath(entry.directory ? path.slice(0, -1) : path) ||
        entry.encrypted ||
        (entry.executable && !entry.directory) ||
        entry.symlink
      )
        throw new Error('Forbidden or duplicate ZIP entry: ' + path);
      names.add(path);
      if (entry.directory) continue;
      const control = path === 'manifest.json' || path === 'blueprint.json';
      if (!control && !assetPath.test(path)) throw new Error('Unsupported asset: ' + path);
      const n = entry.uncompressedSize;
      total += n;
      if (!Number.isSafeInteger(n) || n < 1 || n > (control ? limits.json : limits.asset) || total > limits.total)
        throw new Error('Invalid ZIP entry size: ' + path);
      const out = new Uint8Array(n);
      let used = 0;
      await entry.getData(
        new WritableStream<Uint8Array>({
          write(chunk) {
            if (used + chunk.length > n) throw new Error('Expanded ZIP entry exceeds declared size');
            out.set(chunk, used);
            used += chunk.length;
          },
        }),
      );
      if (used !== n) throw new Error('Incomplete entry: ' + path);
      files.set(path, out);
    }
  } finally {
    await reader.close();
  }
  if (!files.has('manifest.json') || !files.has('blueprint.json'))
    throw new Error('Missing blueprint.json or manifest.json');
  const manifest = readData(decoder.decode(files.get('manifest.json')));
  keys(manifest, ['format', 'version', 'assets'], 'manifest');
  if (manifest.format !== 'worldforge-assets' || manifest.version !== 1 || !Array.isArray(manifest.assets))
    throw new Error('Unsupported asset manifest');
  const text = decoder.decode(files.get('blueprint.json'));
  files.delete('manifest.json');
  files.delete('blueprint.json');
  const assets = [];
  for (const a of manifest.assets) {
    keys(a, ['path', 'size', 'sha256'], 'manifest.assets');
    const path = a.path;
    if (typeof path !== 'string' || !files.has(path)) throw new Error('Missing or duplicate asset ' + path);
    const bytes = files.get(path)!;
    if (a.size !== bytes.length || a.sha256 !== sha256(bytes)) throw new Error('Size/hash mismatch: ' + path);
    try {
      await validateAsset(path, bytes);
    } catch (e) {
      throw new Error(path + ': ' + (e as Error).message);
    }
    assets.push({ path, bytes });
    files.delete(path);
  }
  if (files.size) throw new Error('Unlisted assets: ' + [...files.keys()].join(', '));
  return { text, assets };
}
