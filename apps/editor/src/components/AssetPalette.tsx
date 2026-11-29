import { useMemo, useState } from 'react';
import { importEntries, type ImportEntry } from '@worldforge/project-core';
import { useEditor } from '../state/context';
import { averageColor, readArchive } from '../lib/files';
import { workspace } from '../lib/workspace';
import { blockColor } from '../lib/colors';

export function AssetPalette() {
  const ed = useEditor();
  const [filter, setFilter] = useState('');
  const [tab, setTab] = useState<'assets' | 'registry'>('assets');
  const textures = ed.project.assets.filter((a) => a.kind === 'texture' && a.blockId);
  const ns = ed.project.meta.namespace;

  const doImport = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = '.png,.json,.zip,.jar,.nbt,.schem,.bbmodel';
    inp.onchange = async () => {
      let project = ed.project;
      const allBins: Record<string, Uint8Array> = {};
      const msgs: string[] = [];
      for (const f of Array.from(inp.files ?? [])) {
        const name = f.name.toLowerCase();
        let entries: ImportEntry[], hint: 'file' | 'zip' | 'jar';
        if (name.endsWith('.zip') || name.endsWith('.jar')) { entries = await readArchive(f); hint = name.endsWith('.jar') ? 'jar' : 'zip'; }
        else {
          const base = name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_.-]/g, '_');
          const def = name.endsWith('.png') ? `assets/${ns}/textures/block/${base}.png` : name.endsWith('.json') ? `data/${ns}/worldgen/${base}.json` : `data/${ns}/structure/${base}${name.slice(name.lastIndexOf('.'))}`;
          const path = prompt(`Caminho lógico de ${f.name}`, def);
          if (!path) continue;
          entries = [{ path, bytes: new Uint8Array(await f.arrayBuffer()) }]; hint = 'file';
        }
        const r = importEntries(project, entries, f.name, hint);
        for (const [path, bytes] of Object.entries(r.binaries)) {
          const color = await averageColor(bytes);
          if (color) r.project.assets = r.project.assets.map((a) => (a.path === path ? { ...a, color } : a));
          allBins[path] = bytes;
          if (ed.workspaceOk) await workspace.putAsset(project.meta.id, path, bytes).catch(() => undefined);
        }
        project = r.project;
        msgs.push(`${f.name}: ${r.added} assets, ${r.resources} JSON editáveis, ${r.ignored.length} ignorados (código/binários não executados)${r.warnings.length ? ' · ' + r.warnings[0] : ''}`);
      }
      ed.addBinaries(allBins);
      ed.apply('Importar assets', () => project);
      if (msgs.length) ed.notify(msgs.join(' | '));
    };
    inp.click();
  };

  const pick = (blockId: string) => {
    if (!ed.activeBlockField || ed.selection.kind !== 'dimension') return ed.notify('Clique primeiro num campo de bloco no Inspector.');
    const idx = ed.selection.index, field = ed.activeBlockField;
    ed.apply(`Paleta: ${field} = ${blockId}`, (q) => ({ ...q, dimensions: q.dimensions.map((d, i) => (i === idx ? { ...d, preset: { ...d.preset, params: { ...d.preset.params, [field]: blockId } } } : d)) }));
  };

  const registry = useMemo(() => [...ed.bridge.blocks].filter((b) => b.includes(filter)).slice(0, 400), [ed.bridge.blocks, filter]);
  const assets = textures.filter((a) => a.path.includes(filter) || a.blockId!.includes(filter)).slice(0, 400);
  const imgUrl = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of textures) { const b = ed.binaries.get(a.path); if (b) m.set(a.path, URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' }))); }
    return m;
  }, [textures.length, ed.binaries.size]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="panel grow">
      <div className="panel-head">Paleta de assets <button className="icon tiny" title="Importar PNG/JSON/ZIP/JAR" onClick={doImport}>⤓ Importar</button></div>
      <div className="tabs small">
        <button className={tab === 'assets' ? 'on' : ''} onClick={() => setTab('assets')}>Texturas ({textures.length})</button>
        <button className={tab === 'registry' ? 'on' : ''} onClick={() => setTab('registry')}>Blocos reais ({ed.bridge.blocks.size})</button>
      </div>
      <input className="filter" placeholder="filtrar…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="palette">
        {tab === 'assets' && assets.map((a) => {
          const reg = ed.bridge.status === 'on' ? ed.bridge.blocks.has(a.blockId!) : null;
          return (
            <div key={a.path} className="swatch" title={`${a.blockId}\n${a.path}\n${reg === null ? 'Bridge desconectado' : reg ? 'registrado' : 'só visual (não registrado)'}`}
              onClick={() => pick(a.blockId!)} onDoubleClick={() => ed.select({ kind: 'asset', path: a.path })}>
              {imgUrl.get(a.path) ? <img src={imgUrl.get(a.path)} alt="" /> : <span className="chip" style={{ background: a.color ?? '#555' }} />}
              <span className={`mark ${reg === null ? '' : reg ? 'good' : 'warn'}`} />
            </div>
          );
        })}
        {tab === 'assets' && textures.length === 0 && <p className="hint">Importe PNG, ZIP de recursos ou JAR de mod (lido só como dados).</p>}
        {tab === 'registry' && registry.map((b) => (
          <div key={b} className="swatch wide" title={b} onClick={() => pick(b)}>
            <span className="chip" style={{ background: blockColor(b, ed.blockColors) }} /><span className="name">{b.replace('minecraft:', '')}</span>
          </div>
        ))}
        {tab === 'registry' && ed.bridge.status !== 'on' && <p className="hint">Conecte o Bridge para listar os blocos registrados.</p>}
      </div>
    </section>
  );
}
