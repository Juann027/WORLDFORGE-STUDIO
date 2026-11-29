import JSZip from 'jszip';
import type { FileMap, ImportEntry } from '@worldforge/project-core';

export async function downloadZip(name: string, files: FileMap): Promise<void> {
  const zip = new JSZip();
  // Datas fixas: ZIP reprodutível para os mesmos arquivos.
  const date = new Date(Date.UTC(2020, 0, 1));
  for (const [k, v] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) zip.file(k, v, { date });
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Lê ZIP/JAR apenas como dados: nenhuma classe é carregada ou executada. */
export async function readArchive(file: File): Promise<ImportEntry[]> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const out: ImportEntry[] = [];
  const wanted = (p: string) => /(^|\/)(assets|data)\/.+\.(png|json|mcmeta|nbt|schem|bbmodel)$/.test(p) || p === 'pack.mcmeta' || p === 'version.json' || p === 'net/minecraft/client/Minecraft.class' || /(^|\/)META-INF\/(neoforge\.)?mods\.toml$/.test(p);
  for (const e of Object.values(zip.files)) {
    if (e.dir) continue;
    // Classes e demais binários entram só como nome (sem bytes) para o relatório de ignorados.
    out.push({ path: e.name, bytes: wanted(e.name) ? await e.async('uint8array') : new Uint8Array([0]) });
  }
  return out;
}

export async function averageColor(bytes: Uint8Array): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }));
    const c = new OffscreenCanvas(Math.min(16, bmp.width), Math.min(16, bmp.height));
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let r = 0, gg = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 32) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
    if (!n) return undefined;
    const h = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
    return `#${h(r)}${h(gg)}${h(b)}`;
  } catch { return undefined; }
}

/** Descomprime gzip (Structure NBT) com a API nativa do navegador. */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
