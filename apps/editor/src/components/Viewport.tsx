import { useEffect, useMemo, useRef, useState } from 'react';
import { compareSamples, type TerrainSample } from '@worldforge/worldgen';
import { useEditor } from '../state/context';
import { paintSample, type ViewMode } from './render';
import { Viewport3D } from './Viewport3D';

type Layout = 'approx' | 'native' | 'compare' | '3d';

export function Viewport() {
  const ed = useEditor();
  const [mode, setMode] = useState<ViewMode>('surface');
  const [layout, setLayout] = useState<Layout>('approx');
  const dims = ed.bridge.dimensions;
  const projectDim = ed.project.dimensions[ed.selection.kind === 'dimension' ? ed.selection.index : 0]?.id ?? '';
  const [dimension, setDimension] = useState('');
  const target = dimension || (dims.includes(projectDim) ? projectDim : dims[0] ?? projectDim);
  const pv = ed.preview;
  const cmp = useMemo(() => (ed.approx && ed.native ? compareSamples(ed.approx, ed.native) : null), [ed.approx, ed.native]);
  const running = ed.bridge.status === 'on' && ed.bridge.hello?.server.running;
  const num = (k: keyof typeof pv, v: number) => ed.setPreview({ ...pv, [k]: v });

  return (
    <div className="viewport">
      <div className="toolbar">
        <label>X<input type="number" value={pv.centerX} step={64} onChange={(e) => num('centerX', Number(e.target.value))} /></label>
        <label>Z<input type="number" value={pv.centerZ} step={64} onChange={(e) => num('centerZ', Number(e.target.value))} /></label>
        <label>Área<select value={pv.size} onChange={(e) => num('size', Number(e.target.value))}>{[128, 256, 512, 1024, 2048, 4096].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Passo<select value={pv.step} onChange={(e) => num('step', Number(e.target.value))}>{[1, 2, 4, 8, 16, 32].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <span className="sep" />
        <div className="seg">{(['surface', 'height', 'biome'] as ViewMode[]).map((m) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{{ surface: 'Superfície', height: 'Altura', biome: 'Bioma' }[m]}</button>)}</div>
        <div className="seg">{(['approx', 'native', 'compare', '3d'] as Layout[]).map((m) => <button key={m} className={layout === m ? 'on' : ''} onClick={() => setLayout(m)}>{{ approx: 'Aproximado', native: 'Nativo', compare: 'Comparar', '3d': '3D' }[m]}</button>)}</div>
      </div>
      <div className="toolbar">
        <label>Dimensão nativa<select value={target} onChange={(e) => setDimension(e.target.value)} disabled={!running}>
          {[...new Set([projectDim, ...dims])].filter(Boolean).map((d) => <option key={d} value={d}>{d}{dims.includes(d) ? '' : ' (não carregada)'}</option>)}
        </select></label>
        <button className="primary" disabled={!running || ed.nativeBusy || !dims.includes(target)} onClick={() => { ed.requestNative(target); if (layout === 'approx') setLayout('compare'); }}>{ed.nativeBusy ? 'Amostrando…' : 'Obter amostra nativa'}</button>
        <button disabled={!running || !dims.includes(target) || !ed.bridge.hello?.server.disposable} title="Teleporta o jogador local para o centro (só mundos descartáveis wf-*)"
          onClick={() => ed.bridge.client!.teleport(target, pv.centerX, pv.centerZ).then((r) => ed.notify(`${r.player} teleportado para ${target}`)).catch((e) => ed.notify(String(e.message), 'error'))}>Ver no jogo</button>
        <span className="hint">{ed.bridge.status !== 'on' ? 'Conecte o Bridge para amostras nativas.' : !running ? 'Abra um mundo no Minecraft.' : !dims.includes(projectDim) ? `${projectDim} não está carregada: aplique o datapack num mundo novo wf-*.` : ''}</span>
      </div>
      {cmp && <div className="compare-stats">Δ altura média <b>{cmp.meanAbsHeightDiff.toFixed(1)}</b> · máx <b>{cmp.maxAbsHeightDiff}</b> · terra aprox {(cmp.landA * 100).toFixed(0)}% × nativo {(cmp.landB * 100).toFixed(0)}% · água/terra coincide {(cmp.waterAgreement * 100).toFixed(0)}% <span className="hint">(o preview local usa ruído próprio: espere formas diferentes, mesma escala e proporção)</span></div>}
      <div className={`views ${layout === 'compare' ? 'two' : ''}`}>
        {layout === '3d' ? (ed.native ?? ed.approx) && <Viewport3D sample={(ed.native ?? ed.approx)!} colors={ed.blockColors} />
          : <>
            {(layout === 'approx' || layout === 'compare') && <SampleView sample={ed.approx} mode={mode} />}
            {(layout === 'native' || layout === 'compare') && <SampleView sample={ed.native} mode={mode} empty="Sem amostra nativa. Use “Obter amostra nativa”." />}
          </>}
      </div>
    </div>
  );
}

function SampleView({ sample, mode, empty }: { sample: TerrainSample | null; mode: ViewMode; empty?: string }) {
  const ed = useEditor();
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<string>('');
  useEffect(() => { if (sample && ref.current) paintSample(ref.current, sample, mode, ed.blockColors); }, [sample, mode, ed.blockColors]);
  if (!sample) return <div className="sample empty">{empty ?? 'Sem dados.'}</div>;
  const native = sample.source === 'native';
  return (
    <div className="sample">
      <div className={`badge-src ${native ? 'native' : 'approx'}`}>{native ? `NATIVO · Minecraft · ${sample.dimension}${sample.surfaceSource ? ` · superfície ${sample.surfaceSource}` : ''}` : 'APROXIMADO · preview local (não é o gerador do Minecraft)'}</div>
      <canvas ref={ref} onMouseLeave={() => setHover('')} onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const i = Math.floor(((e.clientX - r.left) / r.width) * sample.width), j = Math.floor(((e.clientY - r.top) / r.height) * sample.depth);
        const k = j * sample.width + i;
        if (k < 0 || k >= sample.heights.length) return;
        setHover(`x ${sample.originX + i * sample.step} z ${sample.originZ + j * sample.step} · y ${sample.heights[k]}${sample.water[k] ? ' (água)' : ''} · ${sample.surfacePalette[sample.surface[k]]} · ${sample.biomePalette[sample.biomes[k]]}`);
      }} />
      <div className="readout">{hover || `${sample.width}×${sample.depth} pontos · passo ${sample.step} · origem ${sample.originX}, ${sample.originZ} · mar ${sample.seaLevel}`}</div>
    </div>
  );
}
